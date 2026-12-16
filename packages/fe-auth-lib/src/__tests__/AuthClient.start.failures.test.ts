import { AuthClient } from "../AuthClient";
import { AuthSignInError } from "../errors";
import {
  buildIdToken,
  createConfig,
  installTestEnv,
  jsonResponse,
  mockFetchRoutes,
  resetTestEnv,
  setWindowLocation,
} from "./test-utils";

describe("failure path - AuthClient start", () => {
  beforeEach(() => {
    installTestEnv();
    setWindowLocation("https://app.telicent.localhost/");
  });

  afterEach(() => {
    resetTestEnv();
  });

  it("shows signed out without redirecting when the network fails", async () => {
    mockFetchRoutes({
      "GET /session/check": () => Promise.reject(new TypeError("offline")),
    });
    const client = new AuthClient(createConfig());

    await expect(client.start()).resolves.toBeUndefined();

    const state = client.getState();
    expect(state.status).toBe("signedOut");
    expect(state.user).toBeNull();
    expect(state.error).toBeInstanceOf(AuthSignInError);
    expect(state.error).toMatchObject({ code: "network" });
    expect(window.location.assign).not.toHaveBeenCalled();
  });

  it.each([
    ["a 200 with no id_token", jsonResponse({ token_type: "Bearer" })],
    ["an id_token that is not a JWT", jsonResponse({ id_token: "nope" })],
    [
      "an id_token missing required claims",
      jsonResponse({ id_token: buildIdToken({ email: undefined }) }),
    ],
    ["a server error", jsonResponse({}, 500)],
  ])("redirects to log in on %s", async (_label, response) => {
    mockFetchRoutes({ "GET /session/check": response });
    const client = new AuthClient(createConfig());

    await client.start();

    expect(window.location.assign).toHaveBeenCalledTimes(1);
    expect(client.getState().status).toBe("loading");
  });

  it("redirects to log in when the body is not JSON", async () => {
    const response = {
      ok: true,
      status: 200,
      json: () => Promise.reject(new SyntaxError("Unexpected token")),
    } as unknown as Response;
    mockFetchRoutes({ "GET /session/check": response });

    await new AuthClient(createConfig()).start();

    expect(window.location.assign).toHaveBeenCalledTimes(1);
  });

  it("shows signed out without redirecting when sessionStorage can't be written", async () => {
    mockFetchRoutes({ "GET /session/check": jsonResponse({}, 401) });
    const setItem = jest.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("storage is off");
    });
    const client = new AuthClient(createConfig());

    await client.start();

    setItem.mockRestore();
    expect(client.getState()).toMatchObject({
      status: "signedOut",
      user: null,
      error: { code: "storageBlocked" },
    });
    expect(window.location.assign).not.toHaveBeenCalled();
  });

  it("still signs in with the cookie when sessionStorage can't be read", async () => {
    mockFetchRoutes({
      "GET /session/check": jsonResponse({ id_token: buildIdToken() }),
    });
    const spies = ["getItem", "removeItem"].map((method) =>
      jest.spyOn(Storage.prototype, method as "getItem").mockImplementation(() => {
        throw new Error("storage is off");
      })
    );
    const client = new AuthClient(createConfig());

    await expect(client.start()).resolves.toBeUndefined();

    spies.forEach((spy) => spy.mockRestore());
    expect(client.getState().status).toBe("signedIn");
  });
});
