import { AuthClient } from "../AuthClient";
import { AUTH_CHANNEL_NAME } from "../constants";
import {
  FakeBroadcastChannel,
  TEST_APP_ORIGIN,
  buildIdToken,
  createConfig,
  flushPromises,
  installFakeBroadcastChannel,
  installTestEnv,
  jsonResponse,
  mockFetchRoutes,
  resetTestEnv,
  setWindowLocation,
  type FetchRoute,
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

describe("failure path - AuthClient signOut", () => {
  beforeEach(() => {
    installTestEnv();
    installFakeBroadcastChannel();
  });

  afterEach(() => {
    resetTestEnv();
  });

  it.each<[string, FetchRoute]>([
    ["can't be reached", () => Promise.reject(new TypeError("offline"))],
    ["fails", jsonResponse({}, 500)],
  ])("still signs out when the server %s", async (_label, route) => {
    const client = await signInSameSite();
    const other = new FakeBroadcastChannel(AUTH_CHANNEL_NAME);
    const received = jest.fn();
    other.addEventListener("message", (event) => received(event.data));
    const signedOut = jest.fn();
    client.on("signedOut", signedOut);
    mockFetchRoutes({ "POST /session/logout": route });

    await expect(client.signOut()).resolves.toBeUndefined();
    await flushPromises();

    expect(client.getState().status).toBe("signedOut");
    expect(signedOut).toHaveBeenCalledWith({ source: "thisTab" });
    expect(received).toHaveBeenCalledWith({ type: "signedOut" });
    expect(window.location.assign).not.toHaveBeenCalled();
  });

  it.each<[string, unknown]>([
    ["a javascript: address", { external_logout: true, logout_url: "javascript:alert(1)" }],
    ["external_logout false", { external_logout: false, logout_url: "https://idp.example/logout" }],
    ["no address", { external_logout: true }],
    ["an address that isn't a URL", { external_logout: true, logout_url: "not a url" }],
  ])("doesn't follow a logout response with %s", async (_label, body) => {
    const client = await signInSameSite();
    mockFetchRoutes({ "POST /session/logout": jsonResponse(body) });

    await client.signOut();

    expect(window.location.assign).not.toHaveBeenCalled();
    expect(client.getState().status).toBe("signedOut");
  });
});
