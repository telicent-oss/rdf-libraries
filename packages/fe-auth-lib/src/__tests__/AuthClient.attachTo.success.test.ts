import { AuthClient } from "../AuthClient";
import { AUTH_CHANNEL_NAME } from "../constants";
import {
  FakeAxios,
  FakeBroadcastChannel,
  TEST_APP_ORIGIN,
  buildIdToken,
  buildUser,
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
    const axios = new FakeAxios();
    client.attachTo(axios);

    await axios.request({ url: "/api/x" });

    const [sent] = axios.adapter.mock.calls[0];
    expect(sent.withCredentials).toBe(true);
    expect(sent.headers).not.toHaveProperty("Authorization");
  });

  it("adds the XSRF token to same-site writes", async () => {
    const client = await signInSameSite();
    setCookies("XSRF-TOKEN=xsrf-1");
    const axios = new FakeAxios();
    client.attachTo(axios);

    await axios.request({ url: "/api/x", method: "post" });

    expect(axios.adapter.mock.calls[0][0].headers).toMatchObject({
      "X-XSRF-TOKEN": "xsrf-1",
    });
  });

  it("sends cross-site requests with the token", async () => {
    const client = await signInCrossSite();
    const axios = new FakeAxios();
    client.attachTo(axios);

    await axios.request({ url: "/api/x" });

    expect(axios.adapter.mock.calls[0][0].headers).toMatchObject({
      Authorization: "Bearer session-1",
    });
  });

  it("holds a 401 and resends it once when the same user signs back in", async () => {
    const client = await signInSameSite();
    const axios = new FakeAxios();
    client.attachTo(axios);
    axios.adapter.mockReturnValueOnce(401);

    const held = axios.request({ url: "/api/x" });
    await flushPromises();
    expect(client.getState().status).toBe("expired");

    await postFromOtherTab({ type: "signedIn", user: buildUser() });

    await expect(held).resolves.toMatchObject({ status: 200 });
    expect(axios.adapter).toHaveBeenCalledTimes(2);
  });

  it("stops adding headers after detach", async () => {
    const client = await signInSameSite();
    const axios = new FakeAxios();
    const detach = client.attachTo(axios);

    detach();
    await axios.request({ url: "/api/x" });

    expect(axios.interceptors.request.handlers.size).toBe(0);
    expect(axios.interceptors.response.handlers.size).toBe(0);
    expect(axios.adapter.mock.calls[0][0].withCredentials).toBeUndefined();
  });

  it("attaches once however many times it's called", async () => {
    const client = await signInSameSite();
    const axios = new FakeAxios();

    const first = client.attachTo(axios);
    const second = client.attachTo(axios);

    expect(second).toBe(first);
    expect(axios.interceptors.request.handlers.size).toBe(1);
    expect(axios.interceptors.response.handlers.size).toBe(1);
  });

  it("keeps two instances separate", async () => {
    const client = await signInSameSite();
    const one = new FakeAxios();
    const two = new FakeAxios();
    const detachOne = client.attachTo(one);
    client.attachTo(two);

    detachOne();
    await two.request({ url: "/api/x" });

    expect(two.adapter.mock.calls[0][0].withCredentials).toBe(true);
  });
});
