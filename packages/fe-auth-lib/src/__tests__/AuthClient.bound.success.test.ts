import { AuthClient } from "../AuthClient";
import { createConfig, installTestEnv, resetTestEnv } from "./test-utils";

describe("happy path - AuthClient methods passed on their own", () => {
  beforeEach(() => installTestEnv());
  afterEach(() => resetTestEnv());

  it("getState and subscribe work unbound, as useSyncExternalStore calls them", () => {
    const { getState, subscribe } = new AuthClient(createConfig());
    const listener = jest.fn();

    const unsubscribe = subscribe(listener);

    expect(getState().status).toBe("loading");
    expect(typeof unsubscribe).toBe("function");
    unsubscribe();
  });

  it("the other public methods are bound too", () => {
    const client = new AuthClient(createConfig());
    const { on, getUserInfo, dispose } = client;

    expect(getUserInfo()).toBeNull();
    expect(typeof on("signedOut", () => {})).toBe("function");
    expect(() => dispose()).not.toThrow();
  });
});
