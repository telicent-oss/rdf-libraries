import { z } from "zod";

/**
 * Claims from the auth server's id_token, used as the signed-in user.
 * Based on JWTConfig.java and OAuth2 standard claims.
 */
export const GetUserInfoSchema = z.object({
  // Core user identity (from JWTConfig.java:169-171)
  sub: z.string(),
  // Display only. The auth server stores whatever address the upstream
  // provider gave it, so a format check here would lock that user out.
  email: z.string(),
  preferred_name: z.string(),
  isActive: z.boolean().optional(),

  // Standard OIDC claims (always present)
  iss: z.string(),
  aud: z.string(),
  exp: z.number(),
  iat: z.number(),
  jti: z.string(),

  // Optional OIDC claims (conditional)
  nonce: z.string().optional(),
  auth_time: z.number().optional(),
  sid: z.string().optional(),
  azp: z.string().optional(),

  // FE client additions
  name: z.string().optional(),
  token_expired: z.boolean().optional(),
  token_expires_at: z.string().optional(),
  source: z.string().optional(),
  externalProvider: z.record(z.string(), z.unknown()).optional(),
});

export type UserInfo = z.infer<typeof GetUserInfoSchema>;

/**
 * Body of GET /session/check when the session is valid. Only id_token is used.
 * Based on SessionTokenResponse.java.
 */
export const SessionCheckResponseSchema = z.object({
  id_token: z.string(),
});

/**
 * AuthClient constructor config. URLs must be absolute.
 */
export const AuthClientConfigSchema = z
  .object({
    clientId: z.string(),
    authServerUrl: z.url(),
    redirectUri: z.url(),
    popupRedirectUri: z.url(),
    scope: z.string(),
  })
  .strict();

export type AuthClientConfig = z.infer<typeof AuthClientConfigSchema>;

export const PendingSignInSchema = z.object({
  state: z.string(),
  nonce: z.string(),
  codeVerifier: z.string(),
  redirectUri: z.url(),
  returnTo: z.string(),
});

export type PendingSignIn = z.infer<typeof PendingSignInSchema>;

/**
 * Body of POST /oauth2/token. Only id_token and sessionToken are used.
 * sessionToken is needed only in cross-site mode.
 */
export const TokenResponseSchema = z.object({
  id_token: z.string(),
  sessionToken: z.string().optional(),
});

export type TokenResponse = z.infer<typeof TokenResponseSchema>;

/**
 * Body of a failed POST /oauth2/token. Only error is used.
 */
export const OAuthErrorResponseSchema = z.object({
  error: z.string(),
});

/**
 * Message the sign-in popup posts to the window that opened it.
 */
export const PopupReturnSchema = z.object({
  type: z.string(),
  clientId: z.string(),
  search: z.string(),
});

/**
 * "Signed in" and "signed out" messages between same-site tabs.
 */
export const TabMessageSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("signedIn"), user: GetUserInfoSchema }),
  z.object({ type: z.literal("signedOut") }),
]);

export type TabMessage = z.infer<typeof TabMessageSchema>;

/**
 * Body of POST /session/logout when the user also has to log out of an
 * outside login provider. A 204 has no body.
 * Based on SessionController.java.
 */
export const ExternalLogoutResponseSchema = z.object({
  external_logout: z.literal(true),
  logout_url: z.url({ protocol: /^https?$/ }),
});
