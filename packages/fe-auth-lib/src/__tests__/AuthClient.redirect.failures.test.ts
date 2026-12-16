import { AuthClient } from "../AuthClient";
import { AuthSignInError, type AuthSignInErrorCode } from "../errors";
import {
  TEST_APP_ORIGIN,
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

const savePendingSignIn = (state = "the-state") => {
  sessionStorage.setItem(
    PENDING_SIGN_IN_KEY,
    JSON.stringify({
      state,
      nonce: "the-nonce",
      codeVerifier: "the-verifier",
      redirectUri: `${TEST_APP_ORIGIN}/callback`,
      returnTo: `${TEST_APP_ORIGIN}/search`,
    })
  );
};

describe("failure path - AuthClient return from login", () => {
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

  // Signed out, code cleared from the address, no redirect, record gone.
  const expectFailedReturn = (
    client: AuthClient,
    code: AuthSignInErrorCode,
    serverError: string | null = null
  ) => {
    const state = client.getState();
    expect(state).toMatchObject({ status: "signedOut", user: null, mode: null });
    expect(state.error).toBeInstanceOf(AuthSignInError);
    expect(state.error).toMatchObject({ code, serverError });
    expect(replaceState).toHaveBeenLastCalledWith(null, "", "/search");
    expect(window.location.assign).not.toHaveBeenCalled();
    expect(window.location.replace).not.toHaveBeenCalled();
    expect(sessionStorage.getItem(PENDING_SIGN_IN_KEY)).toBeNull();
  };

  it.each<[string, AuthSignInErrorCode]>([
    ["consent_required", "consentRequired"],
    ["access_denied", "accountInactive"],
    ["server_error", "exchangeFailed"],
  ])("shows %s from the login page as %s", async (error, code) => {
    setWindowLocation(`${TEST_APP_ORIGIN}/callback?error=${error}&state=the-state`);
    savePendingSignIn();
    const fetchMock = mockFetchRoutes({});
    const client = new AuthClient(createConfig());

    await client.start();

    expect(fetchMock).not.toHaveBeenCalled();
    expectFailedReturn(client, code, error);
  });

  it.each<[string, Response, AuthSignInErrorCode, string | null]>([
    ["consent_required", jsonResponse({ error: "consent_required" }, 400), "consentRequired", "consent_required"],
    ["access_denied", jsonResponse({ error: "access_denied" }, 400), "accountInactive", "access_denied"],
    ["invalid_grant", jsonResponse({ error: "invalid_grant" }, 400), "exchangeFailed", "invalid_grant"],
    ["a 500 with no error", jsonResponse({}, 500), "exchangeFailed", null],
  ])("shows a token swap failing with %s", async (_label, response, code, serverError) => {
    savePendingSignIn();
    mockFetchRoutes({ "POST /oauth2/token": response });
    const client = new AuthClient(createConfig());

    await client.start();

    expectFailedReturn(client, code, serverError);
  });

  it("shows network when the token swap can't connect", async () => {
    savePendingSignIn();
    mockFetchRoutes({
      "POST /oauth2/token": () => Promise.reject(new TypeError("offline")),
    });
    const client = new AuthClient(createConfig());

    await expect(client.start()).resolves.toBeUndefined();

    expectFailedReturn(client, "network");
  });

  const now = () => Math.floor(Date.now() / 1000);

  it.each([
    ["a different nonce", () => ({ nonce: "other" })],
    ["another app's audience", () => ({ nonce: "the-nonce", aud: "other-app" })],
    ["an expired token", () => ({ nonce: "the-nonce", exp: now() - 60 })],
    ["a token issued in the future", () => ({ nonce: "the-nonce", iat: now() + 3600 })],
  ])("rejects %s", async (_label, claims) => {
    savePendingSignIn();
    mockFetchRoutes({
      "POST /oauth2/token": jsonResponse({ id_token: buildIdToken(claims()) }),
    });
    const client = new AuthClient(createConfig());

    await client.start();

    expectFailedReturn(client, "exchangeFailed");
  });

  it("shows network when the second check can't connect", async () => {
    savePendingSignIn();
    mockFetchRoutes({
      "POST /oauth2/token": jsonResponse({
        id_token: buildIdToken({ nonce: "the-nonce" }),
      }),
      "GET /session/check": () => Promise.reject(new TypeError("offline")),
    });
    const client = new AuthClient(createConfig());

    await client.start();

    expectFailedReturn(client, "network");
  });

  it("fails cross-site when there is no sessionToken", async () => {
    savePendingSignIn();
    mockFetchRoutes({
      "POST /oauth2/token": jsonResponse({
        id_token: buildIdToken({ nonce: "the-nonce" }),
      }),
      "GET /session/check": jsonResponse({}, 401),
    });
    const client = new AuthClient(createConfig());

    await client.start();

    expectFailedReturn(client, "exchangeFailed");
  });

  it("goes back to the page asked for, with its query", async () => {
    setWindowLocation(
      `${TEST_APP_ORIGIN}/search/callback?error=access_denied&state=the-state`
    );
    sessionStorage.setItem(
      PENDING_SIGN_IN_KEY,
      JSON.stringify({
        state: "the-state",
        nonce: "the-nonce",
        codeVerifier: "the-verifier",
        redirectUri: `${TEST_APP_ORIGIN}/search/callback`,
        returnTo: `${TEST_APP_ORIGIN}/search/?q=paris`,
      })
    );
    mockFetchRoutes({});
    const client = new AuthClient(
      createConfig({ redirectUri: `${TEST_APP_ORIGIN}/search/callback` })
    );

    await client.start();

    expect(client.getState()).toMatchObject({
      status: "signedOut",
      error: { code: "accountInactive" },
    });
    expect(replaceState).toHaveBeenLastCalledWith(null, "", "/search/?q=paris");
  });

  it("treats a state mismatch as a plain page load", async () => {
    savePendingSignIn("someone-elses-state");
    const fetchMock = mockFetchRoutes({
      "GET /session/check": jsonResponse({ id_token: buildIdToken() }),
    });
    const client = new AuthClient(createConfig());

    await client.start();

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(client.getState()).toMatchObject({ status: "signedIn", mode: "sameSite" });
    expect(sessionStorage.getItem(PENDING_SIGN_IN_KEY)).toBeNull();
  });

  it("treats a missing record as a plain page load", async () => {
    const fetchMock = mockFetchRoutes({
      "GET /session/check": jsonResponse({}, 401),
    });

    await new AuthClient(createConfig()).start();

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(window.location.assign).toHaveBeenCalledTimes(1);
  });
});
