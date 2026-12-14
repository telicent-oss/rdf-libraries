import { AuthClient } from "../AuthClient";
import { AuthCancelledError } from "../errors";
import {
  TEST_APP_ORIGIN,
  TEST_AUTH_SERVER_URL,
  buildIdToken,
  createConfig,
  firePageHide,
  firePageShow,
  flushPromises,
  installFakeBroadcastChannel,
  installTestEnv,
  jsonResponse,
  mockFetchRoutes,
  resetTestEnv,
  setWindowLocation,
} from "./test-utils";

const PENDING_SIGN_IN_KEY = "telicent-auth:pending-sign-in";

const signInSameSite = async (): Promise<AuthClient> => {
  setWindowLocation(`${TEST_APP_ORIGIN}/search`);
  mockFetchRoutes({
    "GET /session/check": jsonResponse({ id_token: buildIdToken() }),
  });
  const client = new AuthClient(createConfig());
  await client.start();
  return client;
};

// Back from the login page, with a cookie that doesn't get through.
const signInCrossSite = async (): Promise<AuthClient> => {
  setWindowLocation(`${TEST_APP_ORIGIN}/callback?code=the-code&state=the-state`);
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
  mockFetchRoutes({
    "POST /oauth2/token": jsonResponse({
      id_token: buildIdToken({ nonce: "the-nonce" }),
      sessionToken: "session-1",
    }),
    "GET /session/check": jsonResponse({}, 401),
  });
  const client = new AuthClient(createConfig());
  await client.start();
  return client;
};

// A 401 puts the client in expired, with the request held. Wrapped in an
// object, so awaiting this doesn't wait for the held request.
const expire = async (client: AuthClient) => {
  mockFetchRoutes({ "GET /api/x": jsonResponse({}, 401) });
  const held = client.fetch("/api/x").catch((error: unknown) => error);
  await flushPromises();
  return { held };
};

describe("happy path - AuthClient page close and restore", () => {
  let replaceState: jest.SpyInstance;

  beforeEach(() => {
    installTestEnv();
    installFakeBroadcastChannel();
    replaceState = jest
      .spyOn(window.history, "replaceState")
      .mockImplementation(() => {});
  });

  afterEach(() => {
    replaceState.mockRestore();
    resetTestEnv();
  });

  it("ends a cross-site session in the background on close", async () => {
    await signInCrossSite();
    const fetchMock = mockFetchRoutes({
      "POST /session/logout": jsonResponse(undefined, 204),
    });

    firePageHide();

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe(`${TEST_AUTH_SERVER_URL}/session/logout`);
    expect(init).toMatchObject({
      method: "POST",
      keepalive: true,
      credentials: "include",
      headers: { Authorization: "Bearer session-1" },
    });
  });

  it("forgets the cross-site token on close", async () => {
    const client = await signInCrossSite();
    mockFetchRoutes({ "POST /session/logout": jsonResponse(undefined, 204) });
    firePageHide();
    const fetchMock = mockFetchRoutes({ "GET /api/x": jsonResponse({}) });

    await client.fetch("/api/x");

    expect(fetchMock.mock.calls[0][1].headers).not.toHaveProperty(
      "Authorization"
    );
  });

  it("checks again on restore and stays signed in as the same user", async () => {
    const client = await signInSameSite();
    const fetchMock = mockFetchRoutes({
      "GET /session/check": jsonResponse({ id_token: buildIdToken() }),
    });
    const statuses: string[] = [];
    client.subscribe(() => statuses.push(client.getState().status));
    const userChanged = jest.fn();
    client.on("userChanged", userChanged);

    firePageShow(true);
    await flushPromises();

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(statuses).toEqual(["loading", "signedIn"]);
    expect(client.getState()).toMatchObject({
      status: "signedIn",
      user: { sub: "user-1" },
    });
    expect(userChanged).not.toHaveBeenCalled();
  });

  it("resends held requests when restored while expired", async () => {
    const client = await signInSameSite();
    const { held } = await expire(client);
    const resumed = jest.fn();
    client.on("resumed", resumed);
    mockFetchRoutes({
      "GET /session/check": jsonResponse({ id_token: buildIdToken() }),
      "GET /api/x": jsonResponse({ ok: true }),
    });

    firePageShow(true);
    await flushPromises();

    const response = await held;
    expect(response).toMatchObject({ status: 200 });
    expect(resumed).toHaveBeenCalledWith({
      user: expect.objectContaining({ sub: "user-1" }),
    });
    expect(client.getState().status).toBe("signedIn");
  });

  it("treats a different user on restore as a user change", async () => {
    const client = await signInSameSite();
    const { held } = await expire(client);
    const userChanged = jest.fn();
    client.on("userChanged", userChanged);
    mockFetchRoutes({
      "GET /session/check": jsonResponse({
        id_token: buildIdToken({ sub: "user-2" }),
      }),
    });

    firePageShow(true);
    await flushPromises();

    expect(userChanged).toHaveBeenCalledWith({
      previous: expect.objectContaining({ sub: "user-1" }),
      current: expect.objectContaining({ sub: "user-2" }),
    });
    const error = await held;
    expect(error).toBeInstanceOf(AuthCancelledError);
    expect(error).toMatchObject({ reason: "userChanged" });
  });

  it("redirects to log in when the session ended while away", async () => {
    await signInCrossSite();
    mockFetchRoutes({
      "POST /session/logout": jsonResponse(undefined, 204),
      "GET /session/check": jsonResponse({}, 401),
    });
    firePageHide();

    firePageShow(true);
    await flushPromises();

    expect(window.location.assign).toHaveBeenCalledWith(
      expect.stringContaining(`${TEST_AUTH_SERVER_URL}/oauth2/authorize?`)
    );
  });
});
