import { AUTH_CHANNEL_NAME } from "./constants";
import {
  AuthCancelledError,
  AuthSignInError,
  type AuthCancelReason,
} from "./errors";
import { decodeIdToken } from "./jwt";
import { createCodeChallenge, randomString } from "./pkce";
import {
  AuthClientConfigSchema,
  ExternalLogoutResponseSchema,
  OAuthErrorResponseSchema,
  PendingSignInSchema,
  PopupReturnSchema,
  SessionCheckResponseSchema,
  TabMessageSchema,
  TokenResponseSchema,
  type AuthClientConfig,
  type PendingSignIn,
  type TabMessage,
  type TokenResponse,
  type UserInfo,
} from "./schemas";
import type {
  AuthState,
  AuthEventMap,
  AuthMode,
  AxiosLikeInstance,
} from "./types";

// Survives the trip to the login page. Deleted as soon as it is read. Holds no token.
const PENDING_SIGN_IN_KEY = "telicent-auth:pending-sign-in";
// Posted by the popup to the window that opened it, on return from login.
const POPUP_RETURN_TYPE = "telicent-auth:popup-return";

const LEGACY_STORAGE_KEYS = [
  "auth_session_id",
  "auth_id_token",
  "oauth_state",
  "oauth_nonce",
  "oauth_code_verifier",
  "oauth_redirect_uri",
];

// Some browsers throw on any sessionStorage access when site data is
// blocked, such as Safari in private browsing. Reads then give nothing,
// writes say no, and removes do nothing.
const readStorage = (key: string): string | null => {
  try {
    return sessionStorage.getItem(key);
  } catch {
    return null;
  }
};

const writeStorage = (key: string, value: string): boolean => {
  try {
    sessionStorage.setItem(key, value);
    return true;
  } catch {
    return false;
  }
};

const removeStorage = (key: string): void => {
  try {
    sessionStorage.removeItem(key);
  } catch {
    // Nothing is stored if storage is off.
  }
};

const removeLegacyStorage = (): void => {
  LEGACY_STORAGE_KEYS.forEach(removeStorage);
};

// Turns the auth server's error word into our error, keeping the word.
const toSignInError = (serverError: string | null): AuthSignInError => {
  if (serverError === "consent_required") {
    return new AuthSignInError("consentRequired", serverError);
  }
  if (serverError === "access_denied") {
    return new AuthSignInError("accountInactive", serverError);
  }
  return new AuthSignInError("exchangeFailed", serverError);
};

// The path to go back to after sign-in. Anything off this origin becomes "/".
const toSameOriginPath = (returnTo: string): string => {
  try {
    const url = new URL(returnTo, window.location.href);
    if (url.origin !== window.location.origin) return "/";
    return `${url.pathname}${url.search}${url.hash}`;
  } catch {
    return "/";
  }
};

// The error word from a failed /oauth2/token response, if there is one.
const readOAuthError = async (response: Response): Promise<string | null> => {
  try {
    const result = OAuthErrorResponseSchema.safeParse(await response.json());
    return result.success ? result.data.error : null;
  } catch {
    return null;
  }
};

// The outside provider's logout page from a /session/logout response, if
// there is one.
const readExternalLogoutUrl = async (
  response: Response
): Promise<string | null> => {
  if (!response.ok) return null;
  try {
    const result = ExternalLogoutResponseSchema.safeParse(
      await response.json()
    );
    return result.success ? result.data.logout_url : null;
  } catch {
    return null;
  }
};

// The XSRF-TOKEN cookie, sent back as X-XSRF-TOKEN on same-site writes.
const readCsrfToken = (): string | null => {
  for (const cookie of document.cookie.split(";")) {
    const [name, ...rest] = cookie.trim().split("=");
    if (name !== "XSRF-TOKEN") continue;
    try {
      return decodeURIComponent(rest.join("="));
    } catch {
      return null;
    }
  }
  return null;
};

// Any header shape as a plain object, so headers can be added with a spread.
// jsdom has no Headers class, so the instanceof check is guarded.
const toHeaderRecord = (headers?: HeadersInit): Record<string, string> => {
  if (!headers) return {};
  if (Array.isArray(headers)) return Object.fromEntries(headers);
  if (typeof Headers !== "undefined" && headers instanceof Headers) {
    const record: Record<string, string> = {};
    headers.forEach((value, key) => {
      record[key] = value;
    });
    return record;
  }
  // Only a plain object is left, but the guarded check above stops TS narrowing.
  return { ...(headers as Record<string, string>) };
};

const WRITE_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);

// How far ahead of this machine's clock a token's issue time may be.
const CLOCK_SKEW_MS = 5 * 60 * 1000;

// A request that got a 401, held until the user signs back in.
interface WaitingRequest {
  resend: () => void;
  cancel: (error: AuthCancelledError) => void;
}

// The fields of an axios request config that attachTo reads or sets.
interface AxiosLikeRequestConfig {
  method?: string;
  headers?: Record<string, unknown>;
  withCredentials?: boolean;
}

// The config and status from an axios error, if it has both.
const readAxiosError = (
  error: unknown
): { config: object; status: number } | null => {
  if (typeof error !== "object" || error === null) return null;
  const { config, response } = error as {
    config?: unknown;
    response?: { status?: unknown };
  };
  if (typeof config !== "object" || config === null) return null;
  if (typeof response?.status !== "number") return null;
  return { config, status: response.status };
};

// A swapped code that passed every check.
interface SignInResult {
  user: UserInfo;
  mode: AuthMode;
  sessionToken: string | null;
}

export class AuthClient {
  #config: AuthClientConfig;
  #handlers: {
    [K in keyof AuthEventMap]: Set<(event: AuthEventMap[K]) => void>;
  } = {
    userChanged: new Set(),
    resumed: new Set(),
    signedOut: new Set(),
  };
  #listeners = new Set<() => void>();
  // Same-site only. Carries "signed in" and "signed out" between tabs.
  #channel: BroadcastChannel | null = null;
  #popupPromise: Promise<UserInfo> | null = null;
  // Cross-site only. Sent as a Bearer header. Never stored.
  #sessionToken: string | null = null;
  #state: AuthState;
  #startPromise: Promise<void> | null = null;
  // Set by start() and cleared by dispose(). While false, nothing joins the
  // tabs, so a check that finishes after dispose() leaves no channel open.
  #listening = false;
  #waiting: WaitingRequest[] = [];
  // Each attached axios instance and its detach function.
  #attached = new WeakMap<object, () => void>();

  constructor(config: AuthClientConfig) {
    this.#config = AuthClientConfigSchema.parse(config);
    this.#state = Object.freeze({
      status: "loading",
      user: null,
      mode: null,
      error: null,
    });
    // Bound, so each can be passed on its own, as useSyncExternalStore does
    // with subscribe and getState.
    this.start = this.start.bind(this);
    this.signInWithRedirect = this.signInWithRedirect.bind(this);
    this.signInWithPopup = this.signInWithPopup.bind(this);
    this.signOut = this.signOut.bind(this);
    this.getState = this.getState.bind(this);
    this.getUserInfo = this.getUserInfo.bind(this);
    this.subscribe = this.subscribe.bind(this);
    this.on = this.on.bind(this) as typeof this.on;
    this.dispose = this.dispose.bind(this);
  }

  // Safe to call again after dispose(). The session check runs once per
  // client, so a start after a dispose picks up from the current state.
  start(): Promise<void> {
    if (!this.#listening) {
      this.#listening = true;
      window.addEventListener("pagehide", this.#onPageHide);
      window.addEventListener("pageshow", this.#onPageShow);
      if (this.#state.mode === "sameSite") this.#joinTabs();
    }
    this.#startPromise ??= this.#check();
    return this.#startPromise;
  }

  async #check(): Promise<void> {
    const opener = this.#popupOpener();
    if (opener) {
      // The opener swaps the code and closes this popup.
      opener.postMessage(
        {
          type: POPUP_RETURN_TYPE,
          clientId: this.#config.clientId,
          search: window.location.search,
        },
        window.location.origin
      );
      return;
    }

    removeLegacyStorage();

    const pending = this.#takePendingSignIn();
    if (pending) {
      await this.#finishRedirect(pending);
      return;
    }

    let response: Response;
    try {
      response = await this.#fetchSessionCheck();
    } catch {
      this.#failSignIn(new AuthSignInError("network"));
      return;
    }

    const user = await this.#readUser(response);
    if (user) {
      this.#completeSignIn({ user, mode: "sameSite", sessionToken: null });
    } else {
      await this.signInWithRedirect();
    }
  }

  // Goes to the login page. The return is matched to this tab through
  // sessionStorage, so if that can't be written the sign-in fails here
  // instead of looping through the login page.
  async signInWithRedirect(): Promise<void> {
    const { redirectUri } = this.#config;
    const { state, nonce, codeVerifier, url } =
      await this.#prepareSignIn(redirectUri);

    const saved = writeStorage(
      PENDING_SIGN_IN_KEY,
      JSON.stringify({
        state,
        nonce,
        codeVerifier,
        redirectUri,
        returnTo: window.location.href,
      })
    );
    if (!saved) {
      this.#failSignIn(new AuthSignInError("storageBlocked"));
      return;
    }
    window.location.assign(url);
  }

  // Opens the login page in a popup. A second call while one is open gets
  // the same sign-in.
  signInWithPopup(): Promise<UserInfo> {
    if (!this.#popupPromise) {
      this.#popupPromise = this.#runPopup().finally(() => {
        this.#popupPromise = null;
      });
    }
    return this.#popupPromise;
  }

  // Ends the session on the auth server, then signs out here and in every
  // same-site tab. Signs out even if the server can't be reached. Goes to
  // the outside provider's logout page last, if the server names one.
  async signOut(): Promise<void> {
    let logoutUrl: string | null = null;
    try {
      const response = await this.#send(
        `${this.#config.authServerUrl}/session/logout`,
        { method: "POST", headers: { Accept: "application/json" } }
      );
      logoutUrl = await readExternalLogoutUrl(response);
    } catch {
      // Signed out here anyway.
    }

    this.#endSession("thisTab");
    this.#postToTabs({ type: "signedOut" });
    if (logoutUrl) window.location.assign(logoutUrl);
  }

  // Fresh one-time values for a sign-in, and the login page address that
  // carries them.
  async #prepareSignIn(redirectUri: string) {
    const state = randomString(16);
    const nonce = randomString(16);
    const codeVerifier = randomString(32);
    const params = new URLSearchParams({
      response_type: "code",
      client_id: this.#config.clientId,
      redirect_uri: redirectUri,
      scope: this.#config.scope,
      state,
      nonce,
      code_challenge: await createCodeChallenge(codeVerifier),
      code_challenge_method: "S256",
    });
    const url = `${this.#config.authServerUrl}/oauth2/authorize?${params}`;
    return { state, nonce, codeVerifier, url };
  }

  getState(): AuthState {
    return this.#state;
  }

  getUserInfo(): UserInfo | null {
    return this.#state.user;
  }

  // For apps to send their requests through. An arrow function, so it still
  // works when passed around on its own. A 401 holds the request until the
  // user signs back in.
  readonly fetch: typeof fetch = async (
    input: RequestInfo | URL,
    init?: RequestInit
  ): Promise<Response> => {
    const sentAs = this.#state.user?.sub;
    // A request body can only be read once, so keep a copy for the resend.
    const copy =
      typeof input === "object" && "clone" in input ? input.clone() : input;
    const response = await this.#send(input, init);

    if (response.status !== 401) return response;
    // The resend goes through #send, so a second 401 is returned, not held.
    const held = this.#holdUnauthorized(sentAs, () => this.#send(copy, init));
    return held ?? response;
  };

  // Adds the login headers to an axios instance's requests, and holds its
  // 401s like fetch does. Returns a function that takes them off again.
  // Attaching the same instance twice does nothing more.
  attachTo<C extends object, R>(instance: AxiosLikeInstance<C, R>): () => void {
    const existing = this.#attached.get(instance);
    if (existing) return existing;

    // The user each request was sent as. Only requests seen here are held.
    const sentAs = new WeakMap<object, string | undefined>();
    // Marks a request already resent once, so a second 401 goes back to the
    // caller. A flag, not a set, because axios copies the config on resend.
    const RESENT = "telicentAuthResent";

    const requestId = instance.interceptors.request.use((config) => {
      const target = config as AxiosLikeRequestConfig;
      target.withCredentials = true;
      target.headers ??= {};
      Object.assign(target.headers, this.#authHeaders(target.method ?? "GET"));
      sentAs.set(config, this.#state.user?.sub);
      return config;
    });

    const responseId = instance.interceptors.response.use(
      undefined,
      (error: unknown) => {
        const failed = readAxiosError(error);
        if (!failed || failed.status !== 401) throw error;
        const { config } = failed;
        if (!sentAs.has(config) || RESENT in config) throw error;

        // Only configs from this instance's interceptor are in sentAs.
        const held = this.#holdUnauthorized(sentAs.get(config), () =>
          instance.request({ ...config, [RESENT]: true } as C)
        );
        if (!held) throw error;
        return held;
      }
    );

    const detach = () => {
      instance.interceptors.request.eject(requestId);
      instance.interceptors.response.eject(responseId);
      this.#attached.delete(instance);
    };
    this.#attached.set(instance, detach);
    return detach;
  }

  subscribe(listener: () => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  on<K extends keyof AuthEventMap>(
    name: K,
    handler: (event: AuthEventMap[K]) => void
  ): () => void {
    this.#handlers[name].add(handler);
    return () => this.#handlers[name].delete(handler);
  }

  dispose(): void {
    this.#listening = false;
    window.removeEventListener("pagehide", this.#onPageHide);
    window.removeEventListener("pageshow", this.#onPageShow);
    this.#leaveTabs();
    this.#cancelWaiting("signedOut");
    this.#listeners.clear();
    this.#handlers.userChanged.clear();
    this.#handlers.resumed.clear();
    this.#handlers.signedOut.clear();
  }

  #emit<K extends keyof AuthEventMap>(name: K, event: AuthEventMap[K]) {
    this.#handlers[name].forEach((handler) => handler(event));
  }

  // On return from the login page: swaps the code for a token, checks it,
  // then asks with the cookie only to work out the mode.
  async #finishRedirect(pending: PendingSignIn): Promise<void> {
    const params = new URL(window.location.href).searchParams;
    const error = params.get("error");
    if (error) {
      this.#failRedirect(toSignInError(error), pending.returnTo);
      return;
    }
    const code = params.get("code");
    if (!code) {
      this.#failRedirect(new AuthSignInError("exchangeFailed"), pending.returnTo);
      return;
    }

    const result = await this.#exchangeCode(
      code,
      pending.redirectUri,
      pending.codeVerifier,
      pending.nonce
    );
    if (result instanceof AuthSignInError) {
      this.#failRedirect(result, pending.returnTo);
      return;
    }

    window.history.replaceState(null, "", toSameOriginPath(pending.returnTo));
    this.#completeSignIn(result);
  }

  // Swaps a code for tokens and checks them. Then asks "am I logged in?" once
  // more with the cookie only. A yes means same-site, so the token is dropped.
  // Returns the error if any step fails.
  async #exchangeCode(
    code: string,
    redirectUri: string,
    codeVerifier: string,
    nonce: string
  ): Promise<SignInResult | AuthSignInError> {
    let response: Response;
    try {
      response = await fetch(`${this.#config.authServerUrl}/oauth2/token`, {
        method: "POST",
        credentials: "include",
        headers: {
          "Content-Type": "application/x-www-form-urlencoded",
          Accept: "application/json",
        },
        body: new URLSearchParams({
          grant_type: "authorization_code",
          client_id: this.#config.clientId,
          code,
          redirect_uri: redirectUri,
          code_verifier: codeVerifier,
        }),
      });
    } catch {
      return new AuthSignInError("network");
    }

    if (!response.ok) {
      return toSignInError(await readOAuthError(response));
    }

    const tokens = await this.#readTokens(response);
    const user = tokens ? decodeIdToken(tokens.id_token) : null;
    if (!tokens || !user || !this.#isValidIdToken(user, nonce)) {
      return new AuthSignInError("exchangeFailed");
    }

    let check: Response;
    try {
      check = await this.#fetchSessionCheck();
    } catch {
      return new AuthSignInError("network");
    }

    if (await this.#readUser(check)) {
      return { user, mode: "sameSite", sessionToken: null };
    }
    if (!tokens.sessionToken) return new AuthSignInError("exchangeFailed");
    return { user, mode: "crossSite", sessionToken: tokens.sessionToken };
  }

  async #runPopup(): Promise<UserInfo> {
    if (this.#state.error) this.#setState({ error: null });
    const { popupRedirectUri } = this.#config;
    const { state, nonce, codeVerifier, url } =
      await this.#prepareSignIn(popupRedirectUri);

    // window.top breaks out of an iframe, such as Storybook's. The popup
    // posts back to the window that opened it, so listen there too.
    const host = window.top || window;
    const popup = host.open(url, "telicent-auth", "width=500,height=650");
    if (!popup) return this.#failPopup(new AuthSignInError("popupBlocked"));

    // The popup's address after login, or null if the user closed it.
    const search = await new Promise<string | null>((resolve) => {
      const onMessage = (event: MessageEvent) => {
        if (event.origin !== window.location.origin) return;
        if (event.source !== popup) return;
        const result = PopupReturnSchema.safeParse(event.data);
        if (
          !result.success ||
          result.data.type !== POPUP_RETURN_TYPE ||
          result.data.clientId !== this.#config.clientId ||
          new URLSearchParams(result.data.search).get("state") !== state
        ) {
          return;
        }
        finish(result.data.search);
      };
      // Polling is the only way to know the popup was closed. While it's on
      // the auth server's address, it's a cross-origin window, and the browser
      // lets us read almost nothing from one: no close event, no unload, but
      // `closed` is allowed. The poll runs only while the user is on the
      // login page. The result comes back by message, which clears the timer.
      // If the auth server ever sent Cross-Origin-Opener-Policy: same-origin,
      // the browser would cut the link and `closed` would read true at once.
      // It doesn't send one today.
      const timer = setInterval(() => {
        if (popup.closed) finish(null);
      }, 500);
      const finish = (value: string | null) => {
        clearInterval(timer);
        host.removeEventListener("message", onMessage);
        resolve(value);
      };
      host.addEventListener("message", onMessage);
    });

    if (search === null) return this.#failPopup(new AuthSignInError("popupClosed"));
    popup.close();

    const params = new URLSearchParams(search);
    const error = params.get("error");
    if (error) return this.#failPopup(toSignInError(error));
    const code = params.get("code");
    if (!code) return this.#failPopup(new AuthSignInError("exchangeFailed"));

    const result = await this.#exchangeCode(
      code,
      popupRedirectUri,
      codeVerifier,
      nonce
    );
    if (result instanceof AuthSignInError) return this.#failPopup(result);
    return this.#completeSignIn(result);
  }

  // Records a failed popup sign-in, then throws it to the caller. Blocked
  // keeps requests waiting so the user can try again. Closed cancels them.
  // Anything else signs the user out.
  #failPopup(error: AuthSignInError): never {
    if (error.code === "popupBlocked") {
      this.#setState({ error });
    } else if (error.code === "popupClosed") {
      this.#cancelWaiting("signInCancelled");
      this.#setState({ error });
    } else {
      this.#cancelWaiting("signedOut");
      this.#sessionToken = null;
      this.#setState({ status: "signedOut", user: null, mode: null, error });
      this.#emit("signedOut", { source: "thisTab" });
    }
    throw error;
  }

  // A different user cancels the old user's waiting requests. The same user,
  // back from expired, resends them. Same-site tells the other tabs, unless
  // the news came from one of them.
  #completeSignIn(
    { user, mode, sessionToken }: SignInResult,
    {
      fromOtherTab = false,
      wasExpired = this.#state.status === "expired",
    }: { fromOtherTab?: boolean; wasExpired?: boolean } = {}
  ): UserInfo {
    const { user: previous } = this.#state;
    // Set first, so resent requests carry the new token.
    this.#sessionToken = sessionToken;
    this.#setState({ status: "signedIn", user, mode, error: null });

    if (mode === "sameSite") {
      this.#joinTabs();
      if (!fromOtherTab) this.#postToTabs({ type: "signedIn", user });
    } else {
      this.#leaveTabs();
    }

    if (previous && previous.sub !== user.sub) {
      this.#cancelWaiting("userChanged");
      this.#emit("userChanged", { previous, current: user });
    } else if (wasExpired) {
      this.#resumeWaiting();
      this.#emit("resumed", { user });
    }
    return user;
  }

  // Joins the same-site tab channel. Does nothing if already joined, or if
  // the browser has no BroadcastChannel.
  #joinTabs(): void {
    if (!this.#listening || this.#channel) return;
    if (typeof BroadcastChannel === "undefined") return;
    this.#channel = new BroadcastChannel(AUTH_CHANNEL_NAME);
    this.#channel.onmessage = (event: MessageEvent) => {
      this.#onTabMessage(event.data);
    };
  }

  #leaveTabs(): void {
    this.#channel?.close();
    this.#channel = null;
  }

  #postToTabs(message: TabMessage): void {
    this.#channel?.postMessage(message);
  }

  // Another tab signed in or out. The cookie is shared, so this tab now has
  // that tab's session too.
  #onTabMessage(data: unknown): void {
    const result = TabMessageSchema.safeParse(data);
    if (!result.success) return;
    const { status, user } = this.#state;
    // A loading tab is about to ask the auth server itself.
    if (status === "loading") return;

    const message = result.data;
    if (status === "signedOut" && message.type === "signedOut") return;
    if (message.type === "signedOut") {
      this.#endSession("otherTab");
      return;
    }
    if (status === "signedIn" && user?.sub === message.user.sub) return;
    this.#completeSignIn(
      { user: message.user, mode: "sameSite", sessionToken: null },
      { fromOtherTab: true }
    );
  }

  // Signed out here or in another tab. Waiting requests are cancelled.
  #endSession(source: AuthEventMap["signedOut"]["source"]): void {
    this.#cancelWaiting("signedOut");
    this.#sessionToken = null;
    this.#setState({ status: "signedOut", user: null, mode: null, error: null });
    this.#emit("signedOut", { source });
  }

  // The tab is closing, refreshing or leaving. A cross-site tab has its own
  // session, so it ends it in the background. #send starts the request
  // before the token is forgotten.
  #onPageHide = (): void => {
    if (this.#state.mode !== "crossSite" || !this.#sessionToken) return;
    this.#send(`${this.#config.authServerUrl}/session/logout`, {
      method: "POST",
      keepalive: true,
    }).catch(() => {
      // Nothing to do while the page closes.
    });
    this.#sessionToken = null;
  };

  #onPageShow = (event: PageTransitionEvent): void => {
    if (event.persisted) void this.#recheck();
  };

  // The back button restored this page from the browser's cache. The
  // session may have ended while it was away, so ask again. The status
  // stays as it is during the check, so the app isn't unmounted.
  async #recheck(): Promise<void> {
    const { status } = this.#state;
    // A signed-out tab waits for its own Sign in click.
    if (status !== "signedIn" && status !== "expired") return;

    let response: Response;
    try {
      response = await this.#fetchSessionCheck();
    } catch {
      // Carry on as before. The next 401 shows the box.
      return;
    }

    const user = await this.#readUser(response);
    if (!user) {
      await this.signInWithRedirect();
      return;
    }
    this.#completeSignIn(
      { user, mode: "sameSite", sessionToken: null },
      { wasExpired: status === "expired" }
    );
  }

  // Sends a request with the login headers for this mode.
  async #send(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
    // jsdom has no Request class, so a Request is spotted by its shape.
    const request =
      typeof input === "object" && "method" in input ? input : null;
    const method = init?.method ?? request?.method ?? "GET";
    const headers = {
      ...toHeaderRecord(request?.headers),
      ...toHeaderRecord(init?.headers),
      ...this.#authHeaders(method),
    };
    return fetch(input, { ...init, headers, credentials: "include" });
  }

  // The login headers for this mode. Cross-site sends the token. Same-site
  // sends no Authorization header, so the cookie always carries the session.
  // Same-site writes add the XSRF token.
  #authHeaders(method: string): Record<string, string> {
    if (this.#state.mode === "crossSite" && this.#sessionToken) {
      return { Authorization: `Bearer ${this.#sessionToken}` };
    }
    if (!WRITE_METHODS.has(method.toUpperCase())) return {};
    const csrfToken = readCsrfToken();
    return csrfToken ? { "X-XSRF-TOKEN": csrfToken } : {};
  }

  // Resends each waiting request once, with fresh headers.
  #resumeWaiting(): void {
    const waiting = this.#waiting;
    this.#waiting = [];
    waiting.forEach(({ resend }) => resend());
  }

  #cancelWaiting(reason: AuthCancelReason): void {
    const waiting = this.#waiting;
    this.#waiting = [];
    waiting.forEach(({ cancel }) => cancel(new AuthCancelledError(reason)));
  }

  // The one decision on a 401, shared by fetch and attachTo. Returns null
  // when the 401 is the caller's to handle, or a promise that settles with
  // the resend once the user signs back in. Throws userChanged when the
  // request went out as a user who has since been replaced.
  #holdUnauthorized<T>(
    sentAs: string | undefined,
    resend: () => Promise<T>
  ): Promise<T> | null {
    const { status, user } = this.#state;
    if (status !== "signedIn" && status !== "expired") return null;
    // The 401 was for the old user's session, so the new one isn't expired.
    if (user?.sub !== sentAs) throw new AuthCancelledError("userChanged");

    if (status === "signedIn") this.#setState({ status: "expired" });
    return new Promise<T>((resolve, reject) => {
      this.#waiting.push({
        resend: () => {
          resend().then(resolve, reject);
        },
        cancel: reject,
      });
    });
  }

  // Cookie only: no Authorization header, so the auth server reads the cookie.
  #fetchSessionCheck(): Promise<Response> {
    return fetch(`${this.#config.authServerUrl}/session/check`, {
      credentials: "include",
      headers: {
        Accept: "application/json",
      },
    });
  }

  async #readTokens(response: Response): Promise<TokenResponse | null> {
    if (!response.ok) return null;

    try {
      const result = TokenResponseSchema.safeParse(await response.json());
      return result.success ? result.data : null;
    } catch {
      return null;
    }
  }

  // The token must be for this sign-in, this app, and valid now.
  #isValidIdToken(user: UserInfo, nonce: string): boolean {
    const now = Date.now();
    return (
      user.nonce === nonce &&
      user.aud === this.#config.clientId &&
      user.exp * 1000 > now &&
      user.iat * 1000 <= now + CLOCK_SKEW_MS
    );
  }

  #failSignIn(error: AuthSignInError): void {
    this.#setState({ status: "signedOut", user: null, mode: null, error });
  }

  // A failed return from the login page. Clears the code from the address
  // and goes back to the page the user asked for.
  #failRedirect(error: AuthSignInError, returnTo: string): void {
    window.history.replaceState(null, "", toSameOriginPath(returnTo));
    this.#failSignIn(error);
  }

  async #readUser(response: Response): Promise<UserInfo | null> {
    if (!response.ok) return null;

    try {
      const body = await response.json();
      const result = SessionCheckResponseSchema.safeParse(body);

      if (!result.success) return null;

      return decodeIdToken(result.data.id_token);
    } catch {
      return null;
    }
  }

  // The window that opened this one, if this is the sign-in popup back from
  // the login page. Otherwise null.
  #popupOpener(): Window | null {
    const opener: Window | null = window.opener;
    const url = new URL(window.location.href);
    const isReturn =
      url.pathname === new URL(this.#config.popupRedirectUri).pathname &&
      url.searchParams.has("state");
    return isReturn ? opener : null;
  }

  // On return from the login page, takes the record saved by
  // signInWithRedirect. Returns null if this is not a return for this tab.
  #takePendingSignIn(): PendingSignIn | null {
    const url = new URL(window.location.href);
    const isReturn =
      url.pathname === new URL(this.#config.redirectUri).pathname &&
      url.searchParams.has("state") &&
      (url.searchParams.has("code") || url.searchParams.has("error"));
    if (!isReturn) return null;

    const stored = readStorage(PENDING_SIGN_IN_KEY);
    removeStorage(PENDING_SIGN_IN_KEY);
    if (!stored) return null;

    try {
      const result = PendingSignInSchema.safeParse(JSON.parse(stored));
      if (!result.success) return null;
      if (result.data.state !== url.searchParams.get("state")) return null;
      return result.data;
    } catch {
      return null;
    }
  }

  #setState(changes: Partial<AuthState>) {
    this.#state = Object.freeze({
      ...this.#state,
      ...changes,
    });
    this.#listeners.forEach((listener) => listener());
  }
}
