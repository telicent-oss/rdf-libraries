import {
  FakeAxios,
  FakeBroadcastChannel,
  buildIdToken,
  decodeJwtPayload,
  fakePopup,
  firePageShow,
  flushPromises,
  installFakeBroadcastChannel,
  installTestEnv,
  jsonResponse,
  mockFetchRoutes,
  postFromPopup,
  removeWindowListeners,
  resetTestEnv,
  trackWindowListeners,
} from "./test-utils";

describe("happy path - AuthClient test helpers", () => {
  beforeEach(() => {
    installTestEnv();
    installFakeBroadcastChannel();
  });

  afterEach(() => {
    resetTestEnv();
  });

  it("answers fetch routes by method and path, in order, repeating the last", async () => {
    const fetchMock = mockFetchRoutes({
      "GET /session/check": [jsonResponse({}, 401), jsonResponse({ id_token: "t" })],
      "POST /session/logout": jsonResponse({}, 204),
    });

    const first = await fetch("https://auth.telicent.localhost/session/check");
    const second = await fetch("https://auth.telicent.localhost/session/check");
    const third = await fetch("https://auth.telicent.localhost/session/check");
    const logout = await fetch("https://auth.telicent.localhost/session/logout", {
      method: "POST",
    });

    expect([first.status, second.status, third.status, logout.status]).toEqual([
      401, 200, 200, 204,
    ]);
    expect(fetchMock).toHaveBeenCalledTimes(4);
    expect(fetchMock.mock.calls[3][1]).toEqual({ method: "POST" });
  });

  it("rejects a request with no mocked route", async () => {
    mockFetchRoutes({});
    await expect(fetch("/unknown")).rejects.toThrow("No mocked route for GET /unknown");
  });

  it("builds an id_token for the test client", () => {
    expect(decodeJwtPayload(buildIdToken({ sub: "user-2" }))).toMatchObject({
      sub: "user-2",
      aud: "test-client",
    });
  });

  it("delivers channel messages to other channels but not the sender", async () => {
    const thisTab = new FakeBroadcastChannel("auth");
    const otherTab = new FakeBroadcastChannel("auth");
    const otherName = new FakeBroadcastChannel("unrelated");
    const received = { thisTab: jest.fn(), otherTab: jest.fn(), otherName: jest.fn() };
    thisTab.onmessage = received.thisTab;
    otherTab.addEventListener("message", received.otherTab);
    otherName.onmessage = received.otherName;

    thisTab.postMessage({ type: "signedOut" });
    expect(received.otherTab).not.toHaveBeenCalled();
    await flushPromises();

    expect(received.thisTab).not.toHaveBeenCalled();
    expect(received.otherName).not.toHaveBeenCalled();
    expect(received.otherTab).toHaveBeenCalledWith({ data: { type: "signedOut" } });
  });

  it("stops delivering to a closed channel", async () => {
    const thisTab = new FakeBroadcastChannel("auth");
    const otherTab = new FakeBroadcastChannel("auth");
    otherTab.onmessage = jest.fn();
    otherTab.close();

    thisTab.postMessage({ type: "signedOut" });
    await flushPromises();

    expect(otherTab.onmessage).not.toHaveBeenCalled();
  });

  it("removes window listeners added during a test", () => {
    const listener = jest.fn();
    window.addEventListener("pageshow", listener);

    removeWindowListeners();
    trackWindowListeners();
    firePageShow(true);

    expect(listener).not.toHaveBeenCalled();
  });

  it("fires pageshow with persisted set", () => {
    const listener = jest.fn();
    window.addEventListener("pageshow", listener);

    firePageShow(true);

    expect(listener.mock.calls[0][0].persisted).toBe(true);
  });

  it("opens a fake popup, or returns null when blocked", () => {
    const popup = fakePopup();
    expect(window.open("https://auth.telicent.localhost")).toBe(popup);
    popup.close();
    expect(popup.closed).toBe(true);

    fakePopup({ blocked: true });
    expect(window.open("https://auth.telicent.localhost")).toBeNull();
  });

  it("posts a message from the popup with origin and source", () => {
    const popup = fakePopup();
    const listener = jest.fn();
    window.addEventListener("message", listener);

    postFromPopup(popup, { type: "telicent-auth:popup-return" }, "https://app.telicent.localhost");

    const event = listener.mock.calls[0][0] as MessageEvent;
    expect([event.data, event.origin, event.source]).toEqual([
      { type: "telicent-auth:popup-return" },
      "https://app.telicent.localhost",
      popup,
    ]);
  });

  it("runs axios interceptors and rejects a failed status with config and response", async () => {
    const axios = new FakeAxios();
    axios.adapter.mockReturnValue(401);
    axios.interceptors.request.use((config) => ({ ...config, method: "post" }));
    const rejected = jest.fn((error: unknown) => Promise.reject(error));
    axios.interceptors.response.use(undefined, rejected);

    await expect(axios.request({ url: "/api/x" })).rejects.toEqual({
      config: { url: "/api/x", method: "post" },
      response: { status: 401 },
    });
    expect(rejected).toHaveBeenCalledTimes(1);
  });

  it("stops running an ejected axios interceptor", async () => {
    const axios = new FakeAxios();
    const id = axios.interceptors.request.use((config) => ({
      ...config,
      withCredentials: true,
    }));
    axios.interceptors.request.eject(id);

    await axios.request({ url: "/api/x" });

    expect(axios.adapter.mock.calls[0][0].withCredentials).toBeUndefined();
  });
});
