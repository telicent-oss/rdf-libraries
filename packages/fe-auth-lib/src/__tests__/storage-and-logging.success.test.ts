import { AuthClient } from "../AuthClient";
import type { UserInfo } from "../schemas";
import {
  TEST_APP_ORIGIN,
  buildIdToken,
  createConfig,
  fakePopup,
  flushPromises,
  installTestEnv,
  jsonResponse,
  mockFetchRoutes,
  popupSignInValues,
  resetTestEnv,
  returnFromPopupLogin,
  setWindowLocation,
} from "./test-utils";

const PENDING_SIGN_IN_KEY = "telicent-auth:pending-sign-in";
const SESSION_TOKEN = "session-1";

const storageValues = (storage: Storage): string[] => {
  const values: string[] = [];
  for (let i = 0; i < storage.length; i++) {
    const key = storage.key(i);
    if (key !== null) values.push(`${key}=${storage.getItem(key)}`);
  }
  return values;
};

const asText = (value: unknown): string => {
  if (typeof value === "string") return value;
  if (value instanceof Error) return `${value.message} ${value.stack ?? ""}`;
  try {
    return JSON.stringify(value) ?? String(value);
  } catch {
    return String(value);
  }
};

const consoleText = (): string[] =>
  [console.log, console.warn, console.error, console.info].flatMap((method) =>
    (method as jest.Mock).mock.calls.flat().map(asText)
  );

// Everywhere a token could end up outside memory.
const expectNoTrace = (client: AuthClient, secrets: string[]) => {
  const places = [
    ...storageValues(sessionStorage),
    ...storageValues(localStorage),
    document.cookie,
    ...consoleText(),
    asText(client.getState()),
  ];
  for (const secret of secrets) {
    expect(places.filter((place) => place.includes(secret))).toEqual([]);
  }
};

const savePendingSignIn = () =>
  sessionStorage.setItem(
    PENDING_SIGN_IN_KEY,
    JSON.stringify({
      state: "the-state",
      nonce: "the-nonce",
      codeVerifier: "the-verifier",
      redirectUri: `${TEST_APP_ORIGIN}/callback`,
      returnTo: `${TEST_APP_ORIGIN}/search`,
    })
  );

describe("happy path - no token in storage or logs", () => {
  let replaceState: jest.SpyInstance;

  beforeEach(() => {
    installTestEnv();
    replaceState = jest
      .spyOn(window.history, "replaceState")
      .mockImplementation(() => {});
  });

  afterEach(() => {
    replaceState.mockRestore();
    resetTestEnv();
  });

  it("same-site page load", async () => {
    setWindowLocation(`${TEST_APP_ORIGIN}/search`);
    const idToken = buildIdToken();
    mockFetchRoutes({ "GET /session/check": jsonResponse({ id_token: idToken }) });
    const client = new AuthClient(createConfig());

    await client.start();

    expect(client.getState().status).toBe("signedIn");
    expectNoTrace(client, [idToken]);
  });

  it("cross-site return from login, a request, then sign-out", async () => {
    setWindowLocation(`${TEST_APP_ORIGIN}/callback?code=the-code&state=the-state`);
    savePendingSignIn();
    const idToken = buildIdToken({ nonce: "the-nonce" });
    mockFetchRoutes({
      "POST /oauth2/token": jsonResponse({ id_token: idToken, sessionToken: SESSION_TOKEN }),
      "GET /session/check": jsonResponse({}, 401),
      "GET /api/x": jsonResponse({ ok: true }),
      "POST /session/logout": jsonResponse(undefined, 204),
    });
    const client = new AuthClient(createConfig());

    await client.start();
    expect(client.getState()).toMatchObject({ status: "signedIn", mode: "crossSite" });
    expectNoTrace(client, [idToken, SESSION_TOKEN]);

    await client.fetch("/api/x");
    expectNoTrace(client, [idToken, SESSION_TOKEN]);

    await client.signOut();
    expectNoTrace(client, [idToken, SESSION_TOKEN]);
  });

  it("popup sign-in after the session expires", async () => {
    setWindowLocation(`${TEST_APP_ORIGIN}/search`);
    mockFetchRoutes({
      "GET /session/check": jsonResponse({ id_token: buildIdToken() }),
    });
    const client = new AuthClient(createConfig());
    await client.start();
    const popup = fakePopup();
    let idToken = "";
    mockFetchRoutes({
      "GET /api/x": [jsonResponse({}, 401), jsonResponse({ ok: true })],
      "POST /oauth2/token": () => {
        idToken = buildIdToken({ nonce: popupSignInValues().nonce });
        return jsonResponse({ id_token: idToken, sessionToken: SESSION_TOKEN });
      },
      "GET /session/check": jsonResponse({ id_token: buildIdToken() }),
    });
    const held = client.fetch("/api/x");
    await flushPromises();

    const signIn = client.signInWithPopup();
    await flushPromises();
    returnFromPopupLogin(popup, `?code=the-code&state=${popupSignInValues().state}`);
    await signIn;
    await held;

    expect(idToken).not.toBe("");
    expectNoTrace(client, [idToken, SESSION_TOKEN]);
  });

  it("a rejected token from login", async () => {
    setWindowLocation(`${TEST_APP_ORIGIN}/callback?code=the-code&state=the-state`);
    savePendingSignIn();
    const idToken = buildIdToken({ nonce: "other" } as Partial<UserInfo>);
    mockFetchRoutes({
      "POST /oauth2/token": jsonResponse({ id_token: idToken, sessionToken: SESSION_TOKEN }),
    });
    const client = new AuthClient(createConfig());

    await client.start();

    expect(client.getState().status).toBe("signedOut");
    expectNoTrace(client, [idToken, SESSION_TOKEN]);
  });
});
