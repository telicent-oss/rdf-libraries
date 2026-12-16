import { AuthClient } from "../AuthClient";
import { AUTH_CHANNEL_NAME } from "../constants";
import { AuthCancelledError } from "../errors";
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

const postFromOtherTab = async (data: unknown) => {
  new FakeBroadcastChannel(AUTH_CHANNEL_NAME).postMessage(data);
  await flushPromises();
};

describe("failure path - AuthClient attachTo", () => {
  beforeEach(() => {
    installTestEnv();
    installFakeBroadcastChannel();
  });

  afterEach(() => {
    resetTestEnv();
  });

  it("cancels a held request when a different user signs in", async () => {
    const client = await signInSameSite();
    const { instance, adapter } = createAxios();
    client.attachTo(instance);
    adapter.mockReturnValueOnce(401);
    const held = instance.get("/api/x").catch((error: unknown) => error);
    await flushPromises();

    await postFromOtherTab({ type: "signedIn", user: buildUser({ sub: "user-2" }) });

    const error = await held;
    expect(error).toBeInstanceOf(AuthCancelledError);
    expect(error).toMatchObject({ reason: "userChanged" });
    expect(adapter).toHaveBeenCalledTimes(1);
  });

  it("returns a second 401 to the caller", async () => {
    // Axios copies the config on request(), so the resend must be marked on
    // the config, not matched by object identity.
    const client = await signInSameSite();
    const { instance, adapter } = createAxios();
    client.attachTo(instance);
    adapter.mockReturnValue(401);
    const held = instance.get("/api/x").catch((error: unknown) => error);
    await flushPromises();
    expect(client.getState().status).toBe("expired");

    await postFromOtherTab({ type: "signedIn", user: buildUser() });

    expect(await held).toMatchObject({ response: { status: 401 } });
    expect(adapter).toHaveBeenCalledTimes(2);
    expect(client.getState().status).toBe("signedIn");
  });

  it("passes other errors straight through", async () => {
    const client = await signInSameSite();
    const { instance, adapter } = createAxios();
    client.attachTo(instance);
    adapter.mockReturnValue(500);

    await expect(instance.get("/api/x")).rejects.toMatchObject({
      response: { status: 500 },
    });
    expect(client.getState().status).toBe("signedIn");
  });

  it("passes a 401 through when signed out", async () => {
    const client = await signInSameSite();
    mockFetchRoutes({ "POST /session/logout": jsonResponse(undefined, 204) });
    await client.signOut();
    const { instance, adapter } = createAxios();
    client.attachTo(instance);
    adapter.mockReturnValue(401);

    await expect(instance.get("/api/x")).rejects.toMatchObject({
      response: { status: 401 },
    });
    expect(client.getState().status).toBe("signedOut");
  });

  it("passes through an error with no response", async () => {
    const client = await signInSameSite();
    const { instance } = createAxios();
    const networkError = new Error("Network Error");
    // Axios runs request interceptors newest first, so adding this before
    // attachTo makes it fail after the login headers were added.
    instance.interceptors.request.use(() => {
      throw networkError;
    });
    client.attachTo(instance);

    await expect(instance.get("/api/x")).rejects.toBe(networkError);
  });
});
