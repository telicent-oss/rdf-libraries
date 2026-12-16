import { AuthClient } from "../AuthClient";
import { AUTH_CHANNEL_NAME } from "../constants";
import { AuthCancelledError } from "../errors";
import {
  FakeBroadcastChannel,
  TEST_APP_ORIGIN,
  TEST_AUTH_SERVER_URL,
  buildIdToken,
  createConfig,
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

// Another tab of the same app. received records what it hears.
const openOtherTab = () => {
  const tab = new FakeBroadcastChannel(AUTH_CHANNEL_NAME);
  const received = jest.fn();
  tab.addEventListener("message", (event) => received(event.data));
  return { tab, received };
};

describe("happy path - AuthClient signOut", () => {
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

  it("ends a same-site session with the cookie only", async () => {
    const client = await signInSameSite();
    const fetchMock = mockFetchRoutes({
      "POST /session/logout": jsonResponse(undefined, 204),
    });

    await client.signOut();

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe(`${TEST_AUTH_SERVER_URL}/session/logout`);
    expect(init.method).toBe("POST");
    expect(init.credentials).toBe("include");
    expect(init.headers).not.toHaveProperty("Authorization");
  });

  it("ends a cross-site session with the token", async () => {
    const client = await signInCrossSite();
    const fetchMock = mockFetchRoutes({
      "POST /session/logout": jsonResponse(undefined, 204),
    });

    await client.signOut();

    expect(fetchMock.mock.calls[0][1].headers).toMatchObject({
      Authorization: "Bearer session-1",
    });
  });

  it("signs this tab out and tells the other tabs", async () => {
    const client = await signInSameSite();
    const other = openOtherTab();
    const signedOut = jest.fn();
    client.on("signedOut", signedOut);
    mockFetchRoutes({ "POST /session/logout": jsonResponse(undefined, 204) });

    await client.signOut();
    await flushPromises();

    expect(client.getState()).toMatchObject({
      status: "signedOut",
      user: null,
      mode: null,
      error: null,
    });
    expect(signedOut).toHaveBeenCalledWith({ source: "thisTab" });
    expect(other.received).toHaveBeenCalledTimes(1);
    expect(other.received).toHaveBeenCalledWith({ type: "signedOut" });
    expect(window.location.assign).not.toHaveBeenCalled();
  });

  it("cancels held requests", async () => {
    const client = await signInSameSite();
    mockFetchRoutes({
      "GET /api/x": jsonResponse({}, 401),
      "POST /session/logout": jsonResponse(undefined, 204),
    });
    const held = client.fetch("/api/x").catch((error: unknown) => error);
    await flushPromises();

    await client.signOut();

    const error = await held;
    expect(error).toBeInstanceOf(AuthCancelledError);
    expect(error).toMatchObject({ reason: "signedOut" });
  });

  it("forgets the cross-site token", async () => {
    const client = await signInCrossSite();
    mockFetchRoutes({ "POST /session/logout": jsonResponse(undefined, 204) });
    await client.signOut();
    const fetchMock = mockFetchRoutes({ "GET /api/x": jsonResponse({}) });

    await client.fetch("/api/x");

    expect(fetchMock.mock.calls[0][1].headers).not.toHaveProperty(
      "Authorization"
    );
  });

  it("goes to the outside provider's logout page after telling the tabs", async () => {
    const client = await signInSameSite();
    const post = jest.spyOn(FakeBroadcastChannel.prototype, "postMessage");
    mockFetchRoutes({
      "POST /session/logout": jsonResponse({
        external_logout: true,
        logout_url: "https://idp.example/logout",
      }),
    });

    await client.signOut();

    const assign = window.location.assign as jest.Mock;
    expect(assign).toHaveBeenCalledWith("https://idp.example/logout");
    expect(post.mock.invocationCallOrder[0]).toBeLessThan(
      assign.mock.invocationCallOrder[0]
    );
    expect(client.getState().status).toBe("signedOut");
    post.mockRestore();
  });
});
