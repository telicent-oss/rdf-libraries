import { AuthClient } from "../AuthClient";
import { createConfig, mockFetchRoutes } from "./test-utils";

describe("happy path - AuthClient core", () => {
  it("starts in the loading state with no user", () => {
    const client = new AuthClient(createConfig());

    expect(client.getState()).toEqual({
      status: "loading",
      user: null,
      mode: null,
      error: null,
    });
    expect(client.getUserInfo()).toBeNull();
  });

  it("returns the same state object on every call", () => {
    const client = new AuthClient(createConfig());

    expect(client.getState()).toBe(client.getState());
  });

  it("freezes the state", () => {
    const client = new AuthClient(createConfig());

    expect(Object.isFrozen(client.getState())).toBe(true);
  });

  it("has no side effects in the constructor", () => {
    const fetchMock = mockFetchRoutes({});

    new AuthClient(createConfig());

    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("returns unsubscribe functions from subscribe and on", () => {
    const client = new AuthClient(createConfig());

    const unsubscribe = client.subscribe(jest.fn());
    const off = client.on("userChanged", jest.fn());

    expect(() => {
      unsubscribe();
      off();
    }).not.toThrow();
  });

  it("can be disposed more than once", () => {
    const client = new AuthClient(createConfig());
    client.subscribe(jest.fn());
    client.on("signedOut", jest.fn());

    expect(() => {
      client.dispose();
      client.dispose();
    }).not.toThrow();
  });
});
