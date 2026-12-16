import { AuthClient } from "../AuthClient";
import { AuthCancelledError } from "../errors";
import {
  TEST_APP_ORIGIN,
  TEST_CLIENT_ID,
  buildIdToken,
  createConfig,
  fakePopup,
  flushPromises,
  installTestEnv,
  jsonResponse,
  mockFetchRoutes,
  popupSignInValues,
  postFromPopup,
  resetTestEnv,
  returnFromPopupLogin,
  setWindowLocation,
  type FakePopup,
} from "./test-utils";

// Signed in, then a request gets a 401 and waits. held settles to the
// response or the error.
const startExpired = async (
  routes: Parameters<typeof mockFetchRoutes>[0] = {}
) => {
  setWindowLocation(`${TEST_APP_ORIGIN}/search`);
  mockFetchRoutes({
    "GET /session/check": jsonResponse({ id_token: buildIdToken() }),
  });
  const client = new AuthClient(createConfig());
  await client.start();
  mockFetchRoutes({ "GET /api/x": jsonResponse({}, 401), ...routes });
  const held = client.fetch("/api/x").catch((error: unknown) => error);
  await flushPromises();
  return { client, held };
};

// True once the promise has resolved or rejected.
const trackSettled = (promise: Promise<unknown>) => {
  const tracker = { settled: false };
  promise.then(
    () => (tracker.settled = true),
    () => (tracker.settled = true)
  );
  return tracker;
};

describe("failure path - AuthClient sign-in popup", () => {
  beforeEach(() => {
    installTestEnv();
    jest.useFakeTimers();
  });

  afterEach(() => {
    jest.useRealTimers();
    resetTestEnv();
  });

  it("keeps requests waiting when the popup is blocked", async () => {
    const { client, held } = await startExpired();
    fakePopup({ blocked: true });

    await expect(client.signInWithPopup()).rejects.toMatchObject({
      code: "popupBlocked",
    });

    const request = trackSettled(held);
    await flushPromises();
    expect(request.settled).toBe(false);
    expect(client.getState()).toMatchObject({
      status: "expired",
      user: { sub: "user-1" },
      error: { code: "popupBlocked" },
    });
  });

  it("cancels waiting requests when the popup is closed", async () => {
    const { client, held } = await startExpired();
    const popup = fakePopup();
    const signIn = client.signInWithPopup();
    await flushPromises();

    popup.closed = true;
    jest.advanceTimersByTime(500);

    await expect(signIn).rejects.toMatchObject({ code: "popupClosed" });
    const error = await held;
    expect(error).toBeInstanceOf(AuthCancelledError);
    expect(error).toMatchObject({ reason: "signInCancelled" });
    expect(client.getState()).toMatchObject({
      status: "expired",
      error: { code: "popupClosed" },
    });
  });

  it.each<
    [
      string,
      Partial<{
        origin: string;
        source: FakePopup;
        clientId: string;
        state: string;
      }>,
    ]
  >([
    ["another origin", { origin: "https://evil.example" }],
    ["another window", { source: { closed: false, close: jest.fn() } }],
    ["another app", { clientId: "other-app" }],
    ["another sign-in", { state: "other-state" }],
  ])("ignores a message from %s", async (_label, change) => {
    const { client } = await startExpired();
    const popup = fakePopup();
    const signIn = trackSettled(client.signInWithPopup());
    await flushPromises();

    postFromPopup(
      change.source ?? popup,
      {
        type: "telicent-auth:popup-return",
        clientId: change.clientId ?? TEST_CLIENT_ID,
        search: `?code=the-code&state=${change.state ?? popupSignInValues().state}`,
      },
      change.origin
    );
    await flushPromises();

    expect(signIn.settled).toBe(false);
    expect(popup.close).not.toHaveBeenCalled();
  });

  it("signs out when the login page refuses the user", async () => {
    const { client, held } = await startExpired();
    const popup = fakePopup();
    const signIn = client.signInWithPopup();
    await flushPromises();

    returnFromPopupLogin(
      popup,
      `?error=access_denied&state=${popupSignInValues().state}`
    );

    await expect(signIn).rejects.toMatchObject({ code: "accountInactive" });
    expect(popup.close).toHaveBeenCalled();
    expect(await held).toMatchObject({ reason: "signedOut" });
    expect(client.getState()).toMatchObject({
      status: "signedOut",
      user: null,
      mode: null,
      error: { code: "accountInactive" },
    });
  });

  it("signs out when the token swap can't connect", async () => {
    const { client } = await startExpired({
      "POST /oauth2/token": () => Promise.reject(new TypeError("offline")),
    });
    const popup = fakePopup();
    const signIn = client.signInWithPopup();
    await flushPromises();

    returnFromPopupLogin(
      popup,
      `?code=the-code&state=${popupSignInValues().state}`
    );

    await expect(signIn).rejects.toMatchObject({ code: "network" });
    expect(client.getState()).toMatchObject({
      status: "signedOut",
      error: { code: "network" },
    });
  });

  it("tells listeners signedOut when the token swap fails", async () => {
    const { client, held } = await startExpired({
      "POST /oauth2/token": jsonResponse({ error: "invalid_grant" }, 400),
    });
    const signedOut = jest.fn();
    client.on("signedOut", signedOut);
    const popup = fakePopup();
    const signIn = client.signInWithPopup();
    await flushPromises();

    returnFromPopupLogin(
      popup,
      `?code=the-code&state=${popupSignInValues().state}`
    );

    await expect(signIn).rejects.toMatchObject({ code: "exchangeFailed" });
    expect(await held).toMatchObject({ reason: "signedOut" });
    expect(signedOut).toHaveBeenCalledTimes(1);
    expect(signedOut).toHaveBeenCalledWith({ source: "thisTab" });
  });
});
