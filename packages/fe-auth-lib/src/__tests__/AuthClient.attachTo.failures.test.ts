import axios, { AxiosError, type InternalAxiosRequestConfig } from "axios";

import { AuthClient } from "../AuthClient";
import { AUTH_CHANNEL_NAME } from "../constants";
import { AuthCancelledError } from "../errors";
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
    const axios = new FakeAxios();
    client.attachTo(axios);
    axios.adapter.mockReturnValueOnce(401);
    const held = axios.request({ url: "/api/x" }).catch((error: unknown) => error);
    await flushPromises();

    await postFromOtherTab({ type: "signedIn", user: buildUser({ sub: "user-2" }) });

    const error = await held;
    expect(error).toBeInstanceOf(AuthCancelledError);
    expect(error).toMatchObject({ reason: "userChanged" });
    expect(axios.adapter).toHaveBeenCalledTimes(1);
  });

  it("returns a second 401 to the caller", async () => {
    const client = await signInSameSite();
    const axios = new FakeAxios();
    client.attachTo(axios);
    axios.adapter.mockReturnValue(401);
    const held = axios.request({ url: "/api/x" }).catch((error: unknown) => error);
    await flushPromises();

    await postFromOtherTab({ type: "signedIn", user: buildUser() });

    expect(await held).toMatchObject({ response: { status: 401 } });
    expect(axios.adapter).toHaveBeenCalledTimes(2);
  });

  it("returns a second 401 to the caller with real axios", async () => {
    // Real axios copies the config on request(), so the resend must be
    // marked on the config, not matched by object identity.
    const client = await signInSameSite();
    const adapter = jest.fn(async (config: InternalAxiosRequestConfig) => {
      throw new AxiosError("Unauthorized", "ERR_BAD_REQUEST", config, null, {
        status: 401,
        statusText: "",
        data: null,
        headers: {},
        config,
      });
    });
    const instance = axios.create({ adapter });
    client.attachTo(instance);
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
    const axios = new FakeAxios();
    client.attachTo(axios);
    axios.adapter.mockReturnValue(500);

    await expect(axios.request({ url: "/api/x" })).rejects.toMatchObject({
      response: { status: 500 },
    });
    expect(client.getState().status).toBe("signedIn");
  });

  it("passes a 401 through when signed out", async () => {
    const client = await signInSameSite();
    mockFetchRoutes({ "POST /session/logout": jsonResponse(undefined, 204) });
    await client.signOut();
    const axios = new FakeAxios();
    client.attachTo(axios);
    axios.adapter.mockReturnValue(401);

    await expect(axios.request({ url: "/api/x" })).rejects.toMatchObject({
      response: { status: 401 },
    });
    expect(client.getState().status).toBe("signedOut");
  });

  it("passes through an error with no response", async () => {
    const client = await signInSameSite();
    const axios = new FakeAxios();
    client.attachTo(axios);
    const networkError = new Error("Network Error");
    axios.interceptors.request.use(() => {
      throw networkError;
    });

    await expect(axios.request({ url: "/api/x" })).rejects.toBe(networkError);
  });
});
