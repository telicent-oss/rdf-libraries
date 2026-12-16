import { AuthClient } from "../AuthClient";
import {
  TEST_APP_ORIGIN,
  buildIdToken,
  createConfig,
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

// Signs in through the login page with a cookie that doesn't get through.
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

const mockApi = () =>
  mockFetchRoutes({
    "GET /api/x": jsonResponse({ ok: true }),
    "POST /api/x": jsonResponse({ ok: true }),
    "PUT /api/x": jsonResponse({ ok: true }),
  });

describe("happy path - AuthClient fetch", () => {
  let replaceState: jest.SpyInstance;

  beforeEach(() => {
    installTestEnv();
    replaceState = jest
      .spyOn(window.history, "replaceState")
      .mockImplementation(() => {});
  });

  afterEach(() => {
    replaceState.mockRestore();
    resetTestEnv();
  });

  it("sends a same-site read with the cookie only", async () => {
    setCookies("XSRF-TOKEN=abc");
    const client = await signInSameSite();
    const fetchMock = mockApi();

    const response = await client.fetch("/api/x");

    expect(response.status).toBe(200);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("/api/x");
    expect(init.headers).toEqual({});
    expect(init.credentials).toBe("include");
  });

  it("adds the CSRF header to a same-site write and keeps the caller's headers", async () => {
    setCookies("XSRF-TOKEN=abc");
    const client = await signInSameSite();
    const fetchMock = mockApi();

    await client.fetch("/api/x", { method: "post", headers: { "X-Trace": "1" } });

    const [, init] = fetchMock.mock.calls[0];
    expect(init.headers).toEqual({ "X-Trace": "1", "X-XSRF-TOKEN": "abc" });
    expect(init.credentials).toBe("include");
  });

  it("sends a same-site write without CSRF when there is no cookie", async () => {
    const client = await signInSameSite();
    const fetchMock = mockApi();

    await client.fetch("/api/x", { method: "POST" });

    expect(fetchMock.mock.calls[0][1].headers).toEqual({});
  });

  it("sends the token as a header cross-site, with no CSRF header", async () => {
    setCookies("XSRF-TOKEN=abc");
    const client = await signInCrossSite();
    const fetchMock = mockApi();

    await client.fetch("/api/x", { method: "POST" });

    const [, init] = fetchMock.mock.calls[0];
    expect(init.headers).toEqual({ Authorization: "Bearer session-1" });
    expect(init.credentials).toBe("include");
  });

  it("keeps caller headers given as a list", async () => {
    const client = await signInCrossSite();
    const fetchMock = mockApi();

    await client.fetch("/api/x", { headers: [["X-Trace", "1"]] });

    expect(fetchMock.mock.calls[0][1].headers).toEqual({
      "X-Trace": "1",
      Authorization: "Bearer session-1",
    });
  });

  it("reads the method and headers from a Request", async () => {
    setCookies("XSRF-TOKEN=abc");
    const client = await signInSameSite();
    const fetchMock = mockApi();
    const request = {
      url: `${TEST_APP_ORIGIN}/api/x`,
      method: "PUT",
      headers: { "X-Trace": "1" },
    } as unknown as Request;

    await client.fetch(request);

    const [input, init] = fetchMock.mock.calls[0];
    expect(input).toBe(request);
    expect(init.headers).toEqual({ "X-Trace": "1", "X-XSRF-TOKEN": "abc" });
  });

  it("works when passed around on its own", async () => {
    const client = await signInCrossSite();
    const fetchMock = mockApi();
    const { fetch: send } = client;

    await send("/api/x");

    expect(fetchMock.mock.calls[0][1].headers).toEqual({
      Authorization: "Bearer session-1",
    });
  });
});
