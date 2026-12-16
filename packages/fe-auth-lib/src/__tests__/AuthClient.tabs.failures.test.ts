import { AuthClient } from "../AuthClient";
import { AUTH_CHANNEL_NAME } from "../constants";
import {
  FakeBroadcastChannel,
  TEST_APP_ORIGIN,
  buildIdToken,
  buildUser,
  createConfig,
  flushPromises,
  installFakeBroadcastChannel,
  installOpener,
  installTestEnv,
  jsonResponse,
  mockFetchRoutes,
  removeFakeBroadcastChannel,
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

const postFromOtherTab = async (data: unknown) => {
  new FakeBroadcastChannel(AUTH_CHANNEL_NAME).postMessage(data);
  await flushPromises();
};

describe("failure path - AuthClient tab messages", () => {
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

  it("ignores the same user signing in while already signed in", async () => {
    const client = await signInSameSite();
    const listener = jest.fn();
    client.subscribe(listener);

    await postFromOtherTab({ type: "signedIn", user: buildUser() });

    expect(listener).not.toHaveBeenCalled();
  });

  it("ignores another tab signing out while already signed out", async () => {
    const client = await signInSameSite();
    await postFromOtherTab({ type: "signedOut" });
    const signedOut = jest.fn();
    client.on("signedOut", signedOut);

    await postFromOtherTab({ type: "signedOut" });

    expect(signedOut).not.toHaveBeenCalled();
    expect(client.getState()).toMatchObject({ status: "signedOut", user: null });
  });

  it.each<[string, unknown]>([
    ["a string", "signedOut"],
    ["no type", { user: buildUser({ sub: "user-2" }) }],
    ["an unknown type", { type: "hello" }],
    ["signed in with no user", { type: "signedIn" }],
    ["signed in with a bad user", { type: "signedIn", user: { sub: "user-2" } }],
  ])("ignores a message with %s", async (_label, data) => {
    const client = await signInSameSite();
    const listener = jest.fn();
    client.subscribe(listener);

    await postFromOtherTab(data);

    expect(listener).not.toHaveBeenCalled();
    expect(client.getState()).toMatchObject({
      status: "signedIn",
      user: { sub: "user-1" },
    });
  });

  it("doesn't replay messages sent before the tab joined", async () => {
    await postFromOtherTab({ type: "signedOut" });

    const client = await signInSameSite();
    await flushPromises();

    expect(client.getState().status).toBe("signedIn");
  });

  it("never opens a channel cross-site", async () => {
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

    expect(client.getState().mode).toBe("crossSite");
    expect(FakeBroadcastChannel.instances).toHaveLength(0);
  });

  it("never opens a channel in the sign-in popup", async () => {
    setWindowLocation(
      `${TEST_APP_ORIGIN}/popup-callback?code=the-code&state=the-state`
    );
    installOpener();
    mockFetchRoutes({});

    await new AuthClient(createConfig()).start();

    expect(FakeBroadcastChannel.instances).toHaveLength(0);
  });

  it("signs in without tab messages when the browser has none", async () => {
    removeFakeBroadcastChannel();

    const client = await signInSameSite();

    expect(client.getState().status).toBe("signedIn");
  });

  it("closes the channel on dispose", async () => {
    const client = await signInSameSite();
    const [channel] = FakeBroadcastChannel.instances;

    client.dispose();

    expect(channel.closed).toBe(true);
  });
});
