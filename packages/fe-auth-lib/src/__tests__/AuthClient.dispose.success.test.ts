import { AuthClient } from "../AuthClient";
import {
  FakeBroadcastChannel,
  TEST_APP_ORIGIN,
  buildIdToken,
  createConfig,
  firePageShow,
  flushPromises,
  installFakeBroadcastChannel,
  installTestEnv,
  jsonResponse,
  mockFetchRoutes,
  resetTestEnv,
  setWindowLocation,
} from "./test-utils";

const signedInCheck = () => jsonResponse({ id_token: buildIdToken() });

describe("happy path - AuthClient dispose then start", () => {
  beforeEach(() => {
    installTestEnv();
    installFakeBroadcastChannel();
    setWindowLocation(`${TEST_APP_ORIGIN}/search`);
  });

  afterEach(() => resetTestEnv());

  it("starts again after dispose without a second session check", async () => {
    const fetchMock = mockFetchRoutes({ "GET /session/check": signedInCheck() });
    const client = new AuthClient(createConfig());
    await client.start();
    client.dispose();

    await client.start();

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(client.getState().status).toBe("signedIn");
  });

  it("listens to the page and the tabs again after a restart", async () => {
    mockFetchRoutes({ "GET /session/check": signedInCheck() });
    const client = new AuthClient(createConfig());
    await client.start();
    client.dispose();
    await client.start();
    const fetchMock = mockFetchRoutes({ "GET /session/check": signedInCheck() });

    firePageShow(true);
    await flushPromises();

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(FakeBroadcastChannel.instances).toHaveLength(2);
    expect(FakeBroadcastChannel.instances[1].closed).toBe(false);
  });

  it("shares one check across a dispose and start during start", async () => {
    let answer: (response: Response) => void = () => {};
    const fetchMock = mockFetchRoutes({
      "GET /session/check": () =>
        new Promise<Response>((resolve) => {
          answer = resolve;
        }),
    });
    const client = new AuthClient(createConfig());
    void client.start();
    client.dispose();
    const second = client.start();

    answer(signedInCheck());
    await second;

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(client.getState().status).toBe("signedIn");
    expect(FakeBroadcastChannel.instances).toHaveLength(1);
  });

  it("leaves no tab channel open when the check finishes after dispose", async () => {
    let answer: (response: Response) => void = () => {};
    mockFetchRoutes({
      "GET /session/check": () =>
        new Promise<Response>((resolve) => {
          answer = resolve;
        }),
    });
    const client = new AuthClient(createConfig());
    const started = client.start();
    client.dispose();

    answer(signedInCheck());
    await started;

    expect(client.getState().status).toBe("signedIn");
    expect(FakeBroadcastChannel.instances).toHaveLength(0);
  });
});
