import { AuthClient } from "../AuthClient";
import { AUTH_CHANNEL_NAME } from "../constants";
import {
  FakeBroadcastChannel,
  TEST_APP_ORIGIN,
  buildIdToken,
  buildUser,
  createAxios,
  createConfig,
  flushPromises,
  installFakeBroadcastChannel,
  installTestEnv,
  jsonResponse,
  mockFetchRoutes,
  resetTestEnv,
  setCookies,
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

const postFromOtherTab = async (data: unknown) => {
  new FakeBroadcastChannel(AUTH_CHANNEL_NAME).postMessage(data);
  await flushPromises();
};

// The headers axios handed to the transport on the nth call, as a plain object.
const sentHeaders = (adapter: ReturnType<typeof createAxios>["adapter"], call = 0) =>
  adapter.mock.calls[call][0].headers.toJSON();

describe("happy path - AuthClient attachTo", () => {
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

  it("sends same-site requests with the cookie and no Authorization header", async () => {
    const client = await signInSameSite();
    const { instance, adapter } = createAxios();
    client.attachTo(instance);

    await instance.get("/api/x");

    expect(adapter.mock.calls[0][0].withCredentials).toBe(true);
    expect(sentHeaders(adapter)).not.toHaveProperty("Authorization");
  });

  it("adds the XSRF token to same-site writes", async () => {
    const client = await signInSameSite();
    setCookies("XSRF-TOKEN=xsrf-1");
    const { instance, adapter } = createAxios();
    client.attachTo(instance);

    await instance.post("/api/x");

    expect(sentHeaders(adapter)).toMatchObject({ "X-XSRF-TOKEN": "xsrf-1" });
  });

  it("sends cross-site requests with the token", async () => {
    const client = await signInCrossSite();
    const { instance, adapter } = createAxios();
    client.attachTo(instance);

    await instance.get("/api/x");

    expect(sentHeaders(adapter)).toMatchObject({
      Authorization: "Bearer session-1",
    });
  });

  it("holds a 401 and resends it once when the same user signs back in", async () => {
    const client = await signInSameSite();
    const { instance, adapter } = createAxios();
    client.attachTo(instance);
    adapter.mockReturnValueOnce(401);

    const held = instance.get("/api/x");
    await flushPromises();
    expect(client.getState().status).toBe("expired");

    await postFromOtherTab({ type: "signedIn", user: buildUser() });

    await expect(held).resolves.toMatchObject({ status: 200 });
    expect(adapter).toHaveBeenCalledTimes(2);
  });

  it("stops adding headers and holding 401s after detach", async () => {
    const client = await signInSameSite();
    const { instance, adapter } = createAxios();
    const detach = client.attachTo(instance);

    detach();
    await instance.get("/api/x");
    adapter.mockReturnValue(401);

    expect(adapter.mock.calls[0][0].withCredentials).toBeUndefined();
    await expect(instance.get("/api/x")).rejects.toMatchObject({
      response: { status: 401 },
    });
    expect(client.getState().status).toBe("signedIn");
  });

  it("attaches once however many times it's called", async () => {
    const client = await signInSameSite();
    const { instance } = createAxios();
    const use = jest.spyOn(instance.interceptors.request, "use");

    const first = client.attachTo(instance);
    const second = client.attachTo(instance);

    expect(second).toBe(first);
    expect(use).toHaveBeenCalledTimes(1);
  });

  it("keeps two instances separate", async () => {
    const client = await signInSameSite();
    const one = createAxios();
    const two = createAxios();
    const detachOne = client.attachTo(one.instance);
    client.attachTo(two.instance);

    detachOne();
    await two.instance.get("/api/x");

    expect(two.adapter.mock.calls[0][0].withCredentials).toBe(true);
  });
});
