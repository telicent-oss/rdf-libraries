import { AuthClientConfigSchema } from "../schemas";

const validConfig = {
  clientId: "search",
  authServerUrl: "https://auth.example.com",
  redirectUri: "https://app.example.com/callback",
  popupRedirectUri: "https://app.example.com/popup-callback",
  scope: "openid profile",
};

describe("AuthClientConfigSchema", () => {
  it("accepts a valid config", () => {
    expect(AuthClientConfigSchema.safeParse(validConfig).success).toBe(true);
  });

  it("rejects unknown keys, including the removed onLogout", () => {
    const result = AuthClientConfigSchema.safeParse({ ...validConfig, onLogout: () => {} });
    expect(result.success).toBe(false);
  });

  it("rejects a relative redirect URL", () => {
    const result = AuthClientConfigSchema.safeParse({ ...validConfig, redirectUri: "/callback" });
    expect(result.success).toBe(false);
  });
});
