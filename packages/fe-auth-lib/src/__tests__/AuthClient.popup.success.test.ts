import { AuthClient } from "../AuthClient";
import { AuthCancelledError } from "../errors";
import type { UserInfo } from "../schemas";
import {
  TEST_APP_ORIGIN,
  TEST_CLIENT_ID,
  buildIdToken,
  createConfig,
  fakePopup,
  flushPromises,
  getOpenSpy,
  installOpener,
  installTestEnv,
  jsonResponse,
  mockFetchRoutes,
  popupSignInValues,
  resetTestEnv,
  returnFromPopupLogin,
  setWindowLocation,
  type FakePopup,
} from "./test-utils";

const signInSameSite = async (): Promise<AuthClient> => {
  setWindowLocation(`${TEST_APP_ORIGIN}/search`);
  mockFetchRoutes({
    "GET /session/check": jsonResponse({ id_token: buildIdToken() }),
  });
  const client = new AuthClient(createConfig());
  await client.start();
  return client;
};

// The token swap answers with the nonce the client sent.
const tokenFor = (claims: Partial<UserInfo> = {}, sessionToken?: string) => () =>
  jsonResponse({
    id_token: buildIdToken({ nonce: popupSignInValues().nonce, ...claims }),
    sessionToken,
  });

const finishPopup = async (popup: FakePopup) => {
  await flushPromises();
  returnFromPopupLogin(
    popup,
    `?code=the-code&state=${popupSignInValues().state}`
  );
};

describe("happy path - AuthClient sign-in popup", () => {
  beforeEach(() => {
    installTestEnv();
  });

  afterEach(() => {
    resetTestEnv();
  });

  it("hands the login result to the opener and does nothing else", async () => {
    setWindowLocation(
      `${TEST_APP_ORIGIN}/popup-callback?code=the-code&state=the-state`
    );
    const opener = installOpener();
    const fetchMock = mockFetchRoutes({});
    const client = new AuthClient(createConfig());

    await client.start();

    expect(opener.postMessage).toHaveBeenCalledTimes(1);
    expect(opener.postMessage).toHaveBeenCalledWith(
      {
        type: "telicent-auth:popup-return",
        clientId: TEST_CLIENT_ID,
        search: "?code=the-code&state=the-state",
      },
      TEST_APP_ORIGIN
    );
    expect(fetchMock).not.toHaveBeenCalled();
    expect(client.getState().status).toBe("loading");
  });

  it("checks the session as normal in a tab opened from another page", async () => {
    setWindowLocation(`${TEST_APP_ORIGIN}/search`);
    const opener = installOpener();
    mockFetchRoutes({
      "GET /session/check": jsonResponse({ id_token: buildIdToken() }),
    });
    const client = new AuthClient(createConfig());

    await client.start();

    expect(opener.postMessage).not.toHaveBeenCalled();
    expect(client.getState().status).toBe("signedIn");
  });

  it("signs in through the popup after a failed start", async () => {
    setWindowLocation(`${TEST_APP_ORIGIN}/search`);
    mockFetchRoutes({
      "GET /session/check": () => Promise.reject(new TypeError("offline")),
    });
    const client = new AuthClient(createConfig());
    await client.start();
    const popup = fakePopup();
    const fetchMock = mockFetchRoutes({
      "POST /oauth2/token": tokenFor(),
      "GET /session/check": jsonResponse({ id_token: buildIdToken() }),
    });

    const signIn = client.signInWithPopup();
    await finishPopup(popup);

    await expect(signIn).resolves.toMatchObject({ sub: "user-1" });
    expect(popup.close).toHaveBeenCalled();
    const body = fetchMock.mock.calls[0][1].body as URLSearchParams;
    expect(body.get("code")).toBe("the-code");
    expect(body.get("redirect_uri")).toBe(`${TEST_APP_ORIGIN}/popup-callback`);
    expect(client.getState()).toMatchObject({
      status: "signedIn",
      mode: "sameSite",
      error: null,
      user: { sub: "user-1" },
    });
  });

  it("resends a held request once when the same user signs back in", async () => {
    const client = await signInSameSite();
    const popup = fakePopup();
    const fetchMock = mockFetchRoutes({
      "GET /api/x": [jsonResponse({}, 401), jsonResponse({ ok: true })],
      "POST /oauth2/token": tokenFor(),
      "GET /session/check": jsonResponse({ id_token: buildIdToken() }),
    });
    const resumed = jest.fn();
    client.on("resumed", resumed);
    const held = client.fetch("/api/x");
    await flushPromises();

    const signIn = client.signInWithPopup();
    await finishPopup(popup);
    await signIn;

    await expect(held).resolves.toMatchObject({ status: 200 });
    expect(fetchMock.mock.calls.filter(([url]) => url === "/api/x")).toHaveLength(2);
    expect(resumed).toHaveBeenCalledWith({
      user: expect.objectContaining({ sub: "user-1" }),
    });
    expect(client.getState().status).toBe("signedIn");
  });

  it("resends cross-site with the new token", async () => {
    const client = await signInSameSite();
    const popup = fakePopup();
    const fetchMock = mockFetchRoutes({
      "GET /api/x": [jsonResponse({}, 401), jsonResponse({ ok: true })],
      "POST /oauth2/token": tokenFor({}, "session-2"),
      "GET /session/check": jsonResponse({}, 401),
    });
    const held = client.fetch("/api/x");
    await flushPromises();

    const signIn = client.signInWithPopup();
    await finishPopup(popup);
    await signIn;
    await held;

    const resend = fetchMock.mock.calls.filter(([url]) => url === "/api/x")[1];
    expect(resend[1].headers).toEqual({ Authorization: "Bearer session-2" });
    expect(client.getState().mode).toBe("crossSite");
  });

  it("cancels a held request when a different user signs in", async () => {
    const client = await signInSameSite();
    const popup = fakePopup();
    const fetchMock = mockFetchRoutes({
      "GET /api/x": jsonResponse({}, 401),
      "POST /oauth2/token": tokenFor({ sub: "user-2" }),
      "GET /session/check": jsonResponse({ id_token: buildIdToken() }),
    });
    const userChanged = jest.fn();
    client.on("userChanged", userChanged);
    const held = client.fetch("/api/x").catch((error: unknown) => error);
    await flushPromises();

    const signIn = client.signInWithPopup();
    await finishPopup(popup);
    await signIn;

    const error = await held;
    expect(error).toBeInstanceOf(AuthCancelledError);
    expect(error).toMatchObject({ reason: "userChanged" });
    expect(fetchMock.mock.calls.filter(([url]) => url === "/api/x")).toHaveLength(1);
    expect(userChanged).toHaveBeenCalledWith({
      previous: expect.objectContaining({ sub: "user-1" }),
      current: expect.objectContaining({ sub: "user-2" }),
    });
    expect(client.getState().user).toMatchObject({ sub: "user-2" });
  });

  it("shares one popup between two calls", async () => {
    const client = await signInSameSite();
    const popup = fakePopup();
    mockFetchRoutes({
      "POST /oauth2/token": tokenFor(),
      "GET /session/check": jsonResponse({ id_token: buildIdToken() }),
    });

    const first = client.signInWithPopup();
    const second = client.signInWithPopup();
    await finishPopup(popup);

    expect(second).toBe(first);
    await first;
    expect(getOpenSpy()).toHaveBeenCalledTimes(1);
  });
});
