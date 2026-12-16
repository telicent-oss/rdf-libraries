import { AuthClient } from "../AuthClient";
import {
  TEST_APP_ORIGIN,
  TEST_AUTH_SERVER_URL,
  buildIdToken,
  createConfig,
  installTestEnv,
  jsonResponse,
  mockFetchRoutes,
  resetTestEnv,
  setWindowLocation,
} from "./test-utils";

const PENDING_SIGN_IN_KEY = "telicent-auth:pending-sign-in";
const RETURN_URL = `${TEST_APP_ORIGIN}/callback?code=the-code&state=the-state`;

const savePendingSignIn = (returnTo = `${TEST_APP_ORIGIN}/search?q=paris`) => {
  sessionStorage.setItem(
    PENDING_SIGN_IN_KEY,
    JSON.stringify({
      state: "the-state",
      nonce: "the-nonce",
      codeVerifier: "the-verifier",
      redirectUri: `${TEST_APP_ORIGIN}/callback`,
      returnTo,
    })
  );
};

const tokenResponse = () =>
  jsonResponse({
    id_token: buildIdToken({ nonce: "the-nonce" }),
    sessionToken: "session-1",
  });

describe("happy path - AuthClient return from login", () => {
  let replaceState: jest.SpyInstance;

  beforeEach(() => {
    installTestEnv();
    setWindowLocation(RETURN_URL);
    replaceState = jest
      .spyOn(window.history, "replaceState")
      .mockImplementation(() => {});
  });

  afterEach(() => {
    replaceState.mockRestore();
    resetTestEnv();
  });

  it("swaps the code for a token", async () => {
    savePendingSignIn();
    const fetchMock = mockFetchRoutes({
      "POST /oauth2/token": tokenResponse(),
      "GET /session/check": jsonResponse({ id_token: buildIdToken() }),
    });

    await new AuthClient(createConfig()).start();

    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe(`${TEST_AUTH_SERVER_URL}/oauth2/token`);
    expect(init.method).toBe("POST");
    expect(init.credentials).toBe("include");
    expect(init.headers).toEqual({
      "Content-Type": "application/x-www-form-urlencoded",
      Accept: "application/json",
    });
    expect(Object.fromEntries(init.body as URLSearchParams)).toEqual({
      grant_type: "authorization_code",
      client_id: "test-client",
      code: "the-code",
      redirect_uri: `${TEST_APP_ORIGIN}/callback`,
      code_verifier: "the-verifier",
    });
  });

  it("signs in with the cookie when the second check says yes", async () => {
    savePendingSignIn();
    mockFetchRoutes({
      "POST /oauth2/token": tokenResponse(),
      "GET /session/check": jsonResponse({ id_token: buildIdToken() }),
    });
    const client = new AuthClient(createConfig());

    await client.start();

    expect(client.getState()).toMatchObject({
      status: "signedIn",
      mode: "sameSite",
      error: null,
      user: { sub: "user-1" },
    });
    expect(replaceState).toHaveBeenLastCalledWith(null, "", "/search?q=paris");
    expect(window.location.assign).not.toHaveBeenCalled();
    expect(sessionStorage.getItem(PENDING_SIGN_IN_KEY)).toBeNull();
  });

  it("signs in cross-site when the second check says no", async () => {
    savePendingSignIn();
    mockFetchRoutes({
      "POST /oauth2/token": tokenResponse(),
      "GET /session/check": jsonResponse({}, 401),
    });
    const client = new AuthClient(createConfig());

    await client.start();

    expect(client.getState()).toMatchObject({
      status: "signedIn",
      mode: "crossSite",
      error: null,
      user: { sub: "user-1" },
    });
    expect(replaceState).toHaveBeenLastCalledWith(null, "", "/search?q=paris");
    expect(window.location.assign).not.toHaveBeenCalled();
  });

  it("accepts a token issued a little ahead of this clock", async () => {
    savePendingSignIn();
    const now = Math.floor(Date.now() / 1000);
    mockFetchRoutes({
      "POST /oauth2/token": jsonResponse({
        id_token: buildIdToken({ nonce: "the-nonce", iat: now + 30 }),
        sessionToken: "session-1",
      }),
      "GET /session/check": jsonResponse({ id_token: buildIdToken() }),
    });
    const client = new AuthClient(createConfig());

    await client.start();

    expect(client.getState()).toMatchObject({ status: "signedIn", error: null });
  });

  it("goes to / when the saved page is on another origin", async () => {
    savePendingSignIn("https://evil.example/steal");
    mockFetchRoutes({
      "POST /oauth2/token": tokenResponse(),
      "GET /session/check": jsonResponse({ id_token: buildIdToken() }),
    });

    await new AuthClient(createConfig()).start();

    expect(replaceState).toHaveBeenLastCalledWith(null, "", "/");
  });
});
