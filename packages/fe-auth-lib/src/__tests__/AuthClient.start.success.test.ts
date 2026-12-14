import { AuthClient } from "../AuthClient";
import {
  TEST_AUTH_SERVER_URL,
  buildIdToken,
  createConfig,
  installTestEnv,
  jsonResponse,
  mockFetchRoutes,
  resetTestEnv,
  setWindowLocation,
} from "./test-utils";

const PAGE_URL = "https://app.telicent.localhost/search?q=paris";
const PENDING_SIGN_IN_KEY = "telicent-auth:pending-sign-in";

describe("happy path - AuthClient start", () => {
  beforeEach(() => {
    installTestEnv();
    setWindowLocation(PAGE_URL);
  });

  afterEach(() => {
    resetTestEnv();
  });

  it("asks the auth server with the cookie only", async () => {
    const fetchMock = mockFetchRoutes({
      "GET /session/check": jsonResponse({ id_token: buildIdToken() }),
    });

    await new AuthClient(createConfig()).start();

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe(`${TEST_AUTH_SERVER_URL}/session/check`);
    expect(init.credentials).toBe("include");
    expect(init.headers).toEqual({ Accept: "application/json" });
  });

  it("signs in with the cookie when the session is valid", async () => {
    mockFetchRoutes({
      "GET /session/check": jsonResponse({
        id_token: buildIdToken({ preferred_name: "Zoë" }),
      }),
    });
    const client = new AuthClient(createConfig());

    await client.start();

    expect(client.getState()).toMatchObject({
      status: "signedIn",
      mode: "sameSite",
      error: null,
      user: { sub: "user-1", preferred_name: "Zoë" },
    });
    expect(client.getUserInfo()).toBe(client.getState().user);
    expect(window.location.assign).not.toHaveBeenCalled();
    expect(sessionStorage.getItem(PENDING_SIGN_IN_KEY)).toBeNull();
  });

  it("redirects to log in once when there is no session", async () => {
    mockFetchRoutes({ "GET /session/check": jsonResponse({}, 401) });
    const client = new AuthClient(createConfig());

    await client.start();

    expect(window.location.assign).toHaveBeenCalledTimes(1);
    const target = new URL(
      (window.location.assign as jest.Mock).mock.calls[0][0]
    );
    expect(`${target.origin}${target.pathname}`).toBe(
      `${TEST_AUTH_SERVER_URL}/oauth2/authorize`
    );

    const params = Object.fromEntries(target.searchParams);
    const pending = JSON.parse(
      sessionStorage.getItem(PENDING_SIGN_IN_KEY) ?? "null"
    );
    expect(params).toEqual({
      response_type: "code",
      client_id: "test-client",
      redirect_uri: "https://app.telicent.localhost/callback",
      scope: "openid profile",
      state: pending.state,
      nonce: pending.nonce,
      code_challenge: "AQID",
      code_challenge_method: "S256",
    });
    expect(pending).toEqual({
      state: expect.any(String),
      nonce: expect.any(String),
      codeVerifier: expect.any(String),
      redirectUri: "https://app.telicent.localhost/callback",
      returnTo: PAGE_URL,
    });
    expect(client.getState().status).toBe("loading");
  });

  it("checks once when start is called twice", async () => {
    const fetchMock = mockFetchRoutes({
      "GET /session/check": jsonResponse({ id_token: buildIdToken() }),
    });
    const client = new AuthClient(createConfig());

    const first = client.start();
    const second = client.start();
    await Promise.all([first, second]);

    expect(second).toBe(first);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("removes the 2.x session storage keys", async () => {
    mockFetchRoutes({
      "GET /session/check": jsonResponse({ id_token: buildIdToken() }),
    });
    const legacyKeys = [
      "auth_session_id",
      "auth_id_token",
      "oauth_state",
      "oauth_nonce",
      "oauth_code_verifier",
      "oauth_redirect_uri",
    ];
    legacyKeys.forEach((key) => sessionStorage.setItem(key, "old"));

    await new AuthClient(createConfig()).start();

    legacyKeys.forEach((key) => {
      expect(sessionStorage.getItem(key)).toBeNull();
    });
  });

  it("tells subscribers when the state changes", async () => {
    mockFetchRoutes({
      "GET /session/check": jsonResponse({ id_token: buildIdToken() }),
    });
    const client = new AuthClient(createConfig());
    const listener = jest.fn(() => client.getState().status);
    client.subscribe(listener);

    await client.start();

    expect(listener).toHaveBeenCalledTimes(1);
    expect(listener).toHaveReturnedWith("signedIn");
  });
});
