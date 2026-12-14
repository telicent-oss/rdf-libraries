import { AuthClient } from "../AuthClient";
import type { AuthClientConfig } from "../schemas";
import { createConfig } from "./test-utils";

describe("failure path - AuthClient core", () => {
  it.each([
    ["clientId is missing", { clientId: undefined }],
    ["authServerUrl is relative", { authServerUrl: "/auth" }],
    ["redirectUri is not a URL", { redirectUri: "callback" }],
  ])("throws when %s", (_label, overrides) => {
    const config = createConfig(overrides as Partial<AuthClientConfig>);

    expect(() => new AuthClient(config)).toThrow();
  });

  it("throws on an unknown config key", () => {
    const config = { ...createConfig(), extra: true } as AuthClientConfig;

    expect(() => new AuthClient(config)).toThrow();
  });
});
