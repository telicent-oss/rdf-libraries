import { AuthClient } from "../AuthClient";
import {
  TEST_APP_ORIGIN,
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

const signInSameSite = async (): Promise<AuthClient> => {
  setWindowLocation(`${TEST_APP_ORIGIN}/search`);
  mockFetchRoutes({
    "GET /session/check": jsonResponse({ id_token: buildIdToken() }),
  });
  const client = new AuthClient(createConfig());
  await client.start();
  return client;
};

describe("failure path - AuthClient page close and restore", () => {
  beforeEach(() => {
    installTestEnv();
    installFakeBroadcastChannel();
  });

  afterEach(() => {
    resetTestEnv();
  });

  it("sends nothing on close in same-site mode", async () => {
    await signInSameSite();
    const fetchMock = mockFetchRoutes({});

    firePageHide();

    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("does nothing on a fresh page show", async () => {
    const client = await signInSameSite();
    const fetchMock = mockFetchRoutes({});
    const listener = jest.fn();
    client.subscribe(listener);

    firePageShow(false);
    await flushPromises();

    expect(fetchMock).not.toHaveBeenCalled();
    expect(listener).not.toHaveBeenCalled();
  });

  it("stays signed out on restore", async () => {
    const client = await signInSameSite();
    mockFetchRoutes({ "POST /session/logout": jsonResponse(undefined, 204) });
    await client.signOut();
    const fetchMock = mockFetchRoutes({});

    firePageShow(true);
    await flushPromises();

    expect(fetchMock).not.toHaveBeenCalled();
    expect(client.getState().status).toBe("signedOut");
    expect(window.location.assign).not.toHaveBeenCalled();
  });

  it("carries on as before when the check can't be reached", async () => {
    const client = await signInSameSite();
    mockFetchRoutes({
      "GET /session/check": () => Promise.reject(new TypeError("offline")),
    });

    firePageShow(true);
    await flushPromises();

    expect(client.getState()).toMatchObject({
      status: "signedIn",
      user: { sub: "user-1" },
    });
    expect(window.location.assign).not.toHaveBeenCalled();
  });

  it("stops listening after dispose", async () => {
    const client = await signInSameSite();
    const fetchMock = mockFetchRoutes({});
    client.dispose();

    firePageHide();
    firePageShow(true);
    await flushPromises();

    expect(fetchMock).not.toHaveBeenCalled();
  });
});
