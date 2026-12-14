import { AuthClient } from "../AuthClient";
import { AuthCancelledError } from "../errors";
import {
  TEST_APP_ORIGIN,
  buildIdToken,
  createConfig,
  flushPromises,
  installTestEnv,
  jsonResponse,
  mockFetchRoutes,
  resetTestEnv,
  setWindowLocation,
} from "./test-utils";

const signInSameSite = async (): Promise<AuthClient> => {
  mockFetchRoutes({
    "GET /session/check": jsonResponse({ id_token: buildIdToken() }),
  });
  const client = new AuthClient(createConfig());
  await client.start();
  return client;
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

describe("failure path - AuthClient fetch", () => {
  beforeEach(() => {
    installTestEnv();
    setWindowLocation(`${TEST_APP_ORIGIN}/search`);
  });

  afterEach(() => {
    resetTestEnv();
  });

  it("holds a request that gets a 401 and marks the session expired", async () => {
    const client = await signInSameSite();
    mockFetchRoutes({ "GET /api/x": jsonResponse({}, 401) });

    const request = trackSettled(client.fetch("/api/x"));
    await flushPromises();

    expect(request.settled).toBe(false);
    expect(client.getState()).toMatchObject({
      status: "expired",
      user: { sub: "user-1" },
    });
  });

  it("tells subscribers once when two requests get a 401", async () => {
    const client = await signInSameSite();
    mockFetchRoutes({ "GET /api/x": jsonResponse({}, 401) });
    const listener = jest.fn();
    client.subscribe(listener);

    void client.fetch("/api/x");
    void client.fetch("/api/x");
    await flushPromises();

    expect(listener).toHaveBeenCalledTimes(1);
    expect(client.getState().status).toBe("expired");
  });

  it("returns a 401 as is while still loading", async () => {
    const client = new AuthClient(createConfig());
    mockFetchRoutes({ "GET /api/x": jsonResponse({}, 401) });

    const response = await client.fetch("/api/x");

    expect(response.status).toBe(401);
    expect(client.getState().status).toBe("loading");
  });

  it("returns a 401 as is when signed out", async () => {
    mockFetchRoutes({
      "GET /session/check": () => Promise.reject(new TypeError("offline")),
    });
    const client = new AuthClient(createConfig());
    await client.start();
    mockFetchRoutes({ "GET /api/x": jsonResponse({}, 401) });

    const response = await client.fetch("/api/x");

    expect(response.status).toBe(401);
    expect(client.getState().status).toBe("signedOut");
  });

  it("returns other errors untouched", async () => {
    const client = await signInSameSite();
    mockFetchRoutes({ "GET /api/x": jsonResponse({}, 500) });

    const response = await client.fetch("/api/x");

    expect(response.status).toBe(500);
    expect(client.getState().status).toBe("signedIn");
  });

  it("copies a Request before sending, for a possible resend", async () => {
    const client = await signInSameSite();
    mockFetchRoutes({ "POST /api/x": jsonResponse({ ok: true }) });
    const request = {
      url: `${TEST_APP_ORIGIN}/api/x`,
      method: "POST",
      headers: {},
      clone: jest.fn(),
    };

    await client.fetch(request as unknown as Request);

    expect(request.clone).toHaveBeenCalledTimes(1);
  });

  it("cancels a held request on dispose", async () => {
    const client = await signInSameSite();
    mockFetchRoutes({ "GET /api/x": jsonResponse({}, 401) });
    const held = client.fetch("/api/x").catch((error: unknown) => error);
    await flushPromises();

    client.dispose();

    const error = await held;
    expect(error).toBeInstanceOf(AuthCancelledError);
    expect(error).toMatchObject({ reason: "signedOut" });
  });
});
