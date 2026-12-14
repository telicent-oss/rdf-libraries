import { TextEncoder as NodeTextEncoder } from "util";
import { setImmediate as realSetImmediate } from "timers";
import {
  GetUserInfoSchema,
  type AuthClientConfig,
  type UserInfo,
} from "../schemas";
import type {
  AxiosLikeInstance,
  AxiosLikeInterceptorManager,
} from "../types";

type JwtPayload = Record<string, unknown>;
type JwtHeader = Record<string, unknown>;

const defaultHeader: JwtHeader = { alg: "none", typ: "JWT" };

const base64UrlEncode = (input: string): string =>
  Buffer.from(input, "utf8")
    .toString("base64")
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=/g, "");

const base64UrlDecode = (input: string): string => {
  const normalized = input.replace(/-/g, "+").replace(/_/g, "/");
  const padded = normalized.padEnd(
    normalized.length + ((4 - (normalized.length % 4)) % 4),
    "="
  );
  return Buffer.from(padded, "base64").toString("utf8");
};

export const buildJwt = (
  payload: JwtPayload,
  header: JwtHeader = defaultHeader
): string => {
  const headerPart = base64UrlEncode(JSON.stringify(header));
  const payloadPart = base64UrlEncode(JSON.stringify(payload));
  return `${headerPart}.${payloadPart}.`;
};

export const decodeJwtPayload = (token: string): JwtPayload | null => {
  try {
    const payloadPart = token.split(".")[1];
    if (!payloadPart) return null;
    return JSON.parse(base64UrlDecode(payloadPart)) as JwtPayload;
  } catch {
    return null;
  }
};

export const installTextEncoder = (): void => {
  if (typeof globalThis.TextEncoder === "undefined") {
    globalThis.TextEncoder = NodeTextEncoder as typeof TextEncoder;
  }
};

export const installBase64 = (): void => {
  if (typeof globalThis.btoa === "undefined") {
    globalThis.btoa = (input: string): string =>
      Buffer.from(input, "binary").toString("base64");
  }
  if (typeof globalThis.atob === "undefined") {
    globalThis.atob = (input: string): string =>
      Buffer.from(input, "base64").toString("binary");
  }
};

let consoleMocks:
  | {
      log: jest.SpyInstance;
      warn: jest.SpyInstance;
      error: jest.SpyInstance;
      info: jest.SpyInstance;
    }
  | undefined;

export const installConsoleMocks = (): void => {
  if (consoleMocks) return;
  consoleMocks = {
    log: jest.spyOn(console, "log").mockImplementation(() => {}),
    warn: jest.spyOn(console, "warn").mockImplementation(() => {}),
    error: jest.spyOn(console, "error").mockImplementation(() => {}),
    info: jest.spyOn(console, "info").mockImplementation(() => {}),
  };
};

export const restoreConsoleMocks = (): void => {
  if (!consoleMocks) return;
  consoleMocks.log.mockRestore();
  consoleMocks.warn.mockRestore();
  consoleMocks.error.mockRestore();
  consoleMocks.info.mockRestore();
  consoleMocks = undefined;
};

let windowListenerSpy: jest.SpyInstance | undefined;

// Each client adds window listeners (pagehide, pageshow, message) that would
// otherwise leak into later tests and fire on their events.
export const trackWindowListeners = (): void => {
  if (windowListenerSpy) return;
  windowListenerSpy = jest.spyOn(window, "addEventListener");
};

export const removeWindowListeners = (): void => {
  if (!windowListenerSpy) return;
  for (const [type, listener, options] of windowListenerSpy.mock.calls) {
    window.removeEventListener(type, listener, options);
  }
  windowListenerSpy.mockRestore();
  windowListenerSpy = undefined;
};

// jsdom's real Location, captured before any test replaces window.location
const originalLocation =
  typeof window === "undefined"
    ? undefined
    : Object.getOwnPropertyDescriptor(window, "location");

export const resetWindowLocation = (): void => {
  if (!originalLocation) return;
  Object.defineProperty(window, "location", originalLocation);
};

export const installCryptoMock = (options?: {
  fillByte?: number;
  digestBytes?: number[];
}): { mockDigest: jest.Mock } => {
  const fillByte = options?.fillByte ?? 1;
  const digestBytes = options?.digestBytes ?? [1, 2, 3];
  const mockDigest = jest
    .fn()
    .mockResolvedValue(new Uint8Array(digestBytes).buffer);

  Object.defineProperty(globalThis, "crypto", {
    value: {
      getRandomValues: <T extends ArrayBufferView>(arr: T): T => {
        const bytes = new Uint8Array(arr.buffer);
        bytes.fill(fillByte);
        return arr;
      },
      subtle: { digest: mockDigest },
    },
    configurable: true,
  });

  return { mockDigest };
};

export const resetSessionStorage = (): void => {
  if (typeof sessionStorage === "undefined") return;
  sessionStorage.clear();
};

export const resetCookies = (): void => {
  if (typeof document === "undefined") return;
  const cookies = document.cookie
    .split(";")
    .map((cookie) => cookie.trim())
    .filter(Boolean);
  for (const cookie of cookies) {
    const name = cookie.split("=")[0];
    document.cookie = `${name}=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/`;
  }
};

export const setCookies = (cookieString: string): void => {
  if (typeof document === "undefined") return;
  const parts = cookieString
    .split(";")
    .map((part) => part.trim())
    .filter(Boolean);
  if (parts.length === 0) return;
  document.cookie = parts.join("; ");
};

export const installTestEnv = (): { mockDigest: jest.Mock } => {
  installTextEncoder();
  installBase64();
  installConsoleMocks();
  trackWindowListeners();
  Object.defineProperty(window, "top", { value: window, writable: true });
  resetSessionStorage();
  resetCookies();
  return installCryptoMock();
};

export const setWindowLocation = (href: string): void => {
  const url = new URL(href);
  Object.defineProperty(window, "location", {
    value: {
      href,
      origin: url.origin,
      pathname: url.pathname,
      search: url.search,
      hash: url.hash,
      assign: jest.fn(),
      replace: jest.fn(),
    },
    writable: true,
    configurable: true,
  });
};

export const resetTestEnv = (): void => {
  resetSessionStorage();
  resetCookies();
  restoreConsoleMocks();
  removeWindowListeners();
  resetWindowLocation();
  removeFakePopup();
  removeOpener();
  removeFakeBroadcastChannel();
};

export const mockPkceValues = (
  client: {
    generateCodeVerifier: () => string;
    generateCodeChallenge: (value: string) => Promise<string>;
    generateState: () => string;
    generateNonce: () => string;
  },
  overrides?: Partial<{
    codeVerifier: string;
    codeChallenge: string;
    state: string;
    nonce: string;
  }>
): {
  codeVerifier: string;
  codeChallenge: string;
  state: string;
  nonce: string;
} => {
  const values = {
    codeVerifier: "ABC_codeVerifier_ABC",
    codeChallenge: "ABC_codeChallenge_ABC",
    state: "ABC_state_ABC",
    nonce: "ABC_nonce_ABC",
    ...overrides,
  };

  jest.spyOn(client, "generateCodeVerifier").mockReturnValue(values.codeVerifier);
  jest
    .spyOn(client, "generateCodeChallenge")
    .mockResolvedValue(values.codeChallenge);
  jest.spyOn(client, "generateState").mockReturnValue(values.state);
  jest.spyOn(client, "generateNonce").mockReturnValue(values.nonce);

  return values;
};

// ---------------------------------------------------------------------------
// AuthClient (3.x) helpers
// ---------------------------------------------------------------------------

export const TEST_CLIENT_ID = "test-client";
export const TEST_AUTH_SERVER_URL = "https://auth.telicent.localhost";
export const TEST_APP_ORIGIN = "https://app.telicent.localhost";

export const createConfig = (
  overrides: Partial<AuthClientConfig> = {}
): AuthClientConfig => ({
  clientId: TEST_CLIENT_ID,
  authServerUrl: TEST_AUTH_SERVER_URL,
  redirectUri: `${TEST_APP_ORIGIN}/callback`,
  popupRedirectUri: `${TEST_APP_ORIGIN}/popup-callback`,
  scope: "openid profile",
  ...overrides,
});

// A valid id_token for TEST_CLIENT_ID. Pass a claim as undefined to drop it.
export const buildIdToken = (claims: Partial<UserInfo> = {}): string => {
  const now = Math.floor(Date.now() / 1000);
  return buildJwt({
    sub: "user-1",
    email: "user-1@telicent.localhost",
    preferred_name: "User One",
    iss: TEST_AUTH_SERVER_URL,
    aud: TEST_CLIENT_ID,
    exp: now + 3600,
    iat: now,
    jti: "jti-1",
    ...claims,
  });
};

// The user buildIdToken's token carries, as a tab message sends it.
export const buildUser = (claims: Partial<UserInfo> = {}): UserInfo =>
  GetUserInfoSchema.parse(decodeJwtPayload(buildIdToken(claims)));

// jsdom under Jest 29 has no Response, so this is a minimal stand-in.
export const jsonResponse = (body: unknown, status = 200): Response => {
  const make = (): Response =>
    ({
      ok: status >= 200 && status < 300,
      status,
      headers: { get: () => "application/json" },
      json: async () => body,
      text: async () => JSON.stringify(body),
      clone: make,
    }) as unknown as Response;
  return make();
};

export type FetchRoute =
  | Response
  | ((init: RequestInit | undefined) => Response | Promise<Response>);

// Routes are keyed "METHOD /path". A list is answered in order and its last
// entry repeats. An unknown route rejects, so a stray request fails the test.
export const mockFetchRoutes = (
  routes: Record<string, FetchRoute | FetchRoute[]>
): jest.Mock => {
  const queues = new Map(
    Object.entries(routes).map(([key, value]) => [
      key,
      Array.isArray(value) ? [...value] : [value],
    ])
  );
  const mock = jest.fn(
    async (input: string | URL | { url: string }, init?: RequestInit) => {
      const url =
        typeof input === "string"
          ? input
          : input instanceof URL
            ? input.href
            : input.url;
      const method = (init?.method ?? (input as { method?: string }).method ?? "GET").toUpperCase();
      const key = `${method} ${new URL(url, TEST_APP_ORIGIN).pathname}`;
      const queue = queues.get(key) ?? [];
      const route = queue.length > 1 ? queue.shift() : queue[0];
      if (!route) throw new Error(`No mocked route for ${key}`);
      return typeof route === "function" ? route(init) : route;
    }
  );
  globalThis.fetch = mock as unknown as typeof fetch;
  return mock;
};

// Waits for pending promises, including fake tab messages. Uses Node's real
// setImmediate so it still works under jest.useFakeTimers().
export const flushPromises = (): Promise<void> =>
  new Promise((resolve) => realSetImmediate(resolve));

type ChannelListener = (event: MessageEvent) => void;

// Same-name channels in one test act as separate tabs. Delivery is async and
// never reaches the sender, like the real BroadcastChannel.
export class FakeBroadcastChannel {
  static instances: FakeBroadcastChannel[] = [];
  readonly name: string;
  onmessage: ChannelListener | null = null;
  closed = false;
  private readonly listeners = new Set<ChannelListener>();

  constructor(name: string) {
    this.name = name;
    FakeBroadcastChannel.instances.push(this);
  }

  postMessage(data: unknown): void {
    if (this.closed) throw new Error("InvalidStateError: channel is closed");
    const copy: unknown = JSON.parse(JSON.stringify(data));
    for (const other of FakeBroadcastChannel.instances) {
      if (other === this || other.name !== this.name) continue;
      void Promise.resolve().then(() => other.deliver(copy));
    }
  }

  addEventListener(type: "message", listener: ChannelListener): void {
    if (type === "message") this.listeners.add(listener);
  }

  removeEventListener(type: "message", listener: ChannelListener): void {
    if (type === "message") this.listeners.delete(listener);
  }

  close(): void {
    this.closed = true;
  }

  private deliver(data: unknown): void {
    if (this.closed) return;
    const event = { data } as unknown as MessageEvent;
    this.onmessage?.(event);
    for (const listener of this.listeners) listener(event);
  }
}

export const installFakeBroadcastChannel = (): void => {
  FakeBroadcastChannel.instances = [];
  Object.defineProperty(globalThis, "BroadcastChannel", {
    value: FakeBroadcastChannel,
    configurable: true,
    writable: true,
  });
};

export const removeFakeBroadcastChannel = (): void => {
  FakeBroadcastChannel.instances = [];
  delete (globalThis as { BroadcastChannel?: unknown }).BroadcastChannel;
};

export interface FakePopup {
  closed: boolean;
  close: jest.Mock;
}

let openSpy: jest.SpyInstance | undefined;

// Stubs window.open. Blocked returns null, as a browser's popup blocker does.
export const fakePopup = (options: { blocked?: boolean } = {}): FakePopup => {
  const popup: FakePopup = {
    closed: false,
    close: jest.fn(() => {
      popup.closed = true;
    }),
  };
  openSpy?.mockRestore();
  openSpy = jest
    .spyOn(window, "open")
    .mockImplementation(() =>
      options.blocked ? null : (popup as unknown as Window)
    );
  return popup;
};

export const getOpenSpy = (): jest.SpyInstance | undefined => openSpy;

export const removeFakePopup = (): void => {
  openSpy?.mockRestore();
  openSpy = undefined;
};

// Delivers a window "message" event as if posted by the popup. jsdom's
// MessageEvent rejects a non-window source, so the fields are set directly.
export const postFromPopup = (
  source: FakePopup,
  data: unknown,
  origin: string = window.location.origin
): void => {
  const event = new Event("message");
  Object.defineProperties(event, {
    data: { value: data },
    origin: { value: origin },
    source: { value: source },
  });
  window.dispatchEvent(event);
};

// The state and nonce the client put in the popup's login page address.
export const popupSignInValues = (): { state: string; nonce: string } => {
  const url = new URL(String(openSpy?.mock.calls[0][0]));
  return {
    state: url.searchParams.get("state") ?? "",
    nonce: url.searchParams.get("nonce") ?? "",
  };
};

// Delivers the popup's message as if the login page sent the user back.
export const returnFromPopupLogin = (popup: FakePopup, search: string): void =>
  postFromPopup(popup, {
    type: "telicent-auth:popup-return",
    clientId: TEST_CLIENT_ID,
    search,
  });

// Inside the popup page: the app window that opened it.
export const installOpener = (): { postMessage: jest.Mock } => {
  const opener = { postMessage: jest.fn() };
  Object.defineProperty(window, "opener", {
    value: opener,
    configurable: true,
    writable: true,
  });
  return opener;
};

export const removeOpener = (): void => {
  Object.defineProperty(window, "opener", {
    value: null,
    configurable: true,
    writable: true,
  });
};

// jsdom has no PageTransitionEvent, so persisted is set directly.
const firePageTransition = (
  type: "pageshow" | "pagehide",
  persisted: boolean
) => {
  const event = new Event(type);
  Object.defineProperty(event, "persisted", { value: persisted });
  window.dispatchEvent(event);
};

export const firePageShow = (persisted: boolean): void =>
  firePageTransition("pageshow", persisted);

export const firePageHide = (): void => firePageTransition("pagehide", false);

export interface FakeAxiosConfig {
  url: string;
  method?: string;
  headers?: Record<string, unknown>;
  withCredentials?: boolean;
}

export interface FakeAxiosResponse {
  status: number;
  config: FakeAxiosConfig;
}

class FakeInterceptorManager<V> implements AxiosLikeInterceptorManager<V> {
  readonly handlers = new Map<
    number,
    {
      fulfilled?: (value: V) => V | Promise<V>;
      rejected?: (error: unknown) => unknown;
    }
  >();
  private nextId = 0;

  use(
    fulfilled?: (value: V) => V | Promise<V>,
    rejected?: (error: unknown) => unknown
  ): number {
    const id = this.nextId++;
    this.handlers.set(id, { fulfilled, rejected });
    return id;
  }

  eject(id: number): void {
    this.handlers.delete(id);
  }
}

// Runs interceptors like axios. adapter answers each request with a status.
// A status of 300 or more rejects with { config, response: { status } }.
export class FakeAxios
  implements AxiosLikeInstance<FakeAxiosConfig, FakeAxiosResponse>
{
  readonly interceptors = {
    request: new FakeInterceptorManager<FakeAxiosConfig>(),
    response: new FakeInterceptorManager<FakeAxiosResponse>(),
  };
  // Gets a copy of each config, so a resend can't change an earlier call.
  readonly adapter = jest.fn<number, [FakeAxiosConfig]>(() => 200);

  async request(config: FakeAxiosConfig): Promise<FakeAxiosResponse> {
    let current = config;
    for (const { fulfilled } of this.interceptors.request.handlers.values()) {
      if (fulfilled) current = await fulfilled(current);
    }
    const status = this.adapter({
      ...current,
      headers: { ...current.headers },
    });
    let result: Promise<FakeAxiosResponse> =
      status < 300
        ? Promise.resolve({ status, config: current })
        : Promise.reject({ config: current, response: { status } });
    for (const { fulfilled, rejected } of this.interceptors.response.handlers.values()) {
      result = result.then(fulfilled, rejected) as Promise<FakeAxiosResponse>;
    }
    return result;
  }
}
