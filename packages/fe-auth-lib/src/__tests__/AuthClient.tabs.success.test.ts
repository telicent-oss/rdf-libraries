import { AuthClient } from "../AuthClient";
import { AUTH_CHANNEL_NAME } from "../constants";
import { AuthCancelledError } from "../errors";
import {
  FakeBroadcastChannel,
  TEST_APP_ORIGIN,
  buildIdToken,
  buildUser,
  createConfig,
  fakePopup,
  flushPromises,
  installFakeBroadcastChannel,
  installTestEnv,
  jsonResponse,
  mockFetchRoutes,
  popupSignInValues,
  resetTestEnv,
  returnFromPopupLogin,
  setWindowLocation,
} from "./test-utils";

// Another tab of the same app. received records what it hears.
const openOtherTab = () => {
  const tab = new FakeBroadcastChannel(AUTH_CHANNEL_NAME);
  const received = jest.fn();
  tab.addEventListener("message", (event) => received(event.data));
  return { tab, received };
};

const signInSameSite = async (): Promise<AuthClient> => {
  setWindowLocation(`${TEST_APP_ORIGIN}/search`);
  mockFetchRoutes({
    "GET /session/check": jsonResponse({ id_token: buildIdToken() }),
  });
  const client = new AuthClient(createConfig());
  await client.start();
  return client;
};

// Signed in, then a request gets a 401 and waits. held settles to the
// response or the error.
const startExpired = async (
  routes: Parameters<typeof mockFetchRoutes>[0] = {}
) => {
  const client = await signInSameSite();
  mockFetchRoutes({ "GET /api/x": jsonResponse({}, 401), ...routes });
  const held = client.fetch("/api/x").catch((error: unknown) => error);
  await flushPromises();
  return { client, held };
};

describe("happy path - AuthClient tab messages", () => {
  beforeEach(() => {
    installTestEnv();
    installFakeBroadcastChannel();
  });

  afterEach(() => {
    resetTestEnv();
  });

  it("tells other tabs when a page load signs in", async () => {
    const other = openOtherTab();

    await signInSameSite();
    await flushPromises();

    expect(other.received).toHaveBeenCalledTimes(1);
    expect(other.received).toHaveBeenCalledWith({
      type: "signedIn",
      user: expect.objectContaining({ sub: "user-1" }),
    });
  });

  it("tells other tabs after a same-site popup sign-in", async () => {
    const { client } = await startExpired();
    const other = openOtherTab();
    const popup = fakePopup();
    mockFetchRoutes({
      "POST /oauth2/token": () =>
        jsonResponse({
          id_token: buildIdToken({ nonce: popupSignInValues().nonce }),
        }),
      "GET /session/check": jsonResponse({ id_token: buildIdToken() }),
    });

    const signIn = client.signInWithPopup();
    await flushPromises();
    returnFromPopupLogin(
      popup,
      `?code=the-code&state=${popupSignInValues().state}`
    );
    await signIn;
    await flushPromises();

    expect(other.received).toHaveBeenCalledWith({
      type: "signedIn",
      user: expect.objectContaining({ sub: "user-1" }),
    });
  });

  it("resends held requests when another tab signs the same user back in", async () => {
    const { client, held } = await startExpired({
      "GET /api/x": [jsonResponse({}, 401), jsonResponse({ ok: true })],
    });
    const resumed = jest.fn();
    client.on("resumed", resumed);
    const other = openOtherTab();

    other.tab.postMessage({ type: "signedIn", user: buildUser() });
    await flushPromises();

    expect(await held).toMatchObject({ status: 200 });
    expect(resumed).toHaveBeenCalledWith({
      user: expect.objectContaining({ sub: "user-1" }),
    });
    expect(client.getState()).toMatchObject({
      status: "signedIn",
      mode: "sameSite",
    });
  });

  it("cancels held requests when another tab signs in a different user", async () => {
    const { client, held } = await startExpired();
    const userChanged = jest.fn();
    client.on("userChanged", userChanged);
    const other = openOtherTab();

    other.tab.postMessage({
      type: "signedIn",
      user: buildUser({ sub: "user-2" }),
    });
    await flushPromises();

    const error = await held;
    expect(error).toBeInstanceOf(AuthCancelledError);
    expect(error).toMatchObject({ reason: "userChanged" });
    expect(userChanged).toHaveBeenCalledWith({
      previous: expect.objectContaining({ sub: "user-1" }),
      current: expect.objectContaining({ sub: "user-2" }),
    });
    expect(client.getState()).toMatchObject({
      status: "signedIn",
      user: { sub: "user-2" },
    });
  });

  it("signs out when another tab signs out", async () => {
    const { client, held } = await startExpired();
    const signedOut = jest.fn();
    client.on("signedOut", signedOut);
    const other = openOtherTab();

    other.tab.postMessage({ type: "signedOut" });
    await flushPromises();

    const error = await held;
    expect(error).toBeInstanceOf(AuthCancelledError);
    expect(error).toMatchObject({ reason: "signedOut" });
    expect(signedOut).toHaveBeenCalledWith({ source: "otherTab" });
    expect(client.getState()).toMatchObject({
      status: "signedOut",
      user: null,
      mode: null,
      error: null,
    });
  });

  it("signs back in when another tab signs in after a sign-out", async () => {
    const client = await signInSameSite();
    const other = openOtherTab();
    other.tab.postMessage({ type: "signedOut" });
    await flushPromises();
    const userChanged = jest.fn();
    const resumed = jest.fn();
    client.on("userChanged", userChanged);
    client.on("resumed", resumed);

    other.tab.postMessage({
      type: "signedIn",
      user: buildUser({ sub: "user-2" }),
    });
    await flushPromises();

    expect(client.getState()).toMatchObject({
      status: "signedIn",
      user: { sub: "user-2" },
      mode: "sameSite",
      error: null,
    });
    expect(userChanged).not.toHaveBeenCalled();
    expect(resumed).not.toHaveBeenCalled();
    expect(other.received).not.toHaveBeenCalled();
  });

  it("doesn't pass on news from another tab", async () => {
    await signInSameSite();
    const sender = openOtherTab();
    const listener = openOtherTab();

    sender.tab.postMessage({
      type: "signedIn",
      user: buildUser({ sub: "user-2" }),
    });
    await flushPromises();

    expect(listener.received).toHaveBeenCalledTimes(1);
  });

  it("leaves the tab channel when a sign-in comes back cross-site", async () => {
    const { client } = await startExpired();
    const [channel] = FakeBroadcastChannel.instances;
    const popup = fakePopup();
    mockFetchRoutes({
      "POST /oauth2/token": () =>
        jsonResponse({
          id_token: buildIdToken({ nonce: popupSignInValues().nonce }),
          sessionToken: "session-2",
        }),
      "GET /session/check": jsonResponse({}, 401),
    });

    const signIn = client.signInWithPopup();
    await flushPromises();
    returnFromPopupLogin(
      popup,
      `?code=the-code&state=${popupSignInValues().state}`
    );
    await signIn;

    expect(channel.closed).toBe(true);
    expect(client.getState().mode).toBe("crossSite");
  });
});
