export type AuthCancelReason = "userChanged" | "signedOut" | "signInCancelled";
export const AUTH_SIGN_IN_ERROR_CODES = [
  "popupBlocked",
  "popupClosed",
  "accountInactive",
  "consentRequired",
  "exchangeFailed",
  "network",
  "storageBlocked",
] as const;

export type AuthSignInErrorCode = (typeof AUTH_SIGN_IN_ERROR_CODES)[number];

export class AuthCancelledError extends Error {
  readonly reason: AuthCancelReason;
  constructor(reason: AuthCancelReason) {
    super(`Request cancelled: ${reason}`);
    this.reason = reason;
  }

  readonly name = "AuthCancelledError" as const;
  readonly code = "cancelled" as const;
}

export class AuthSignInError extends Error {
  readonly code: AuthSignInErrorCode;
  // The auth server's own error word, such as "access_denied", when it sent one.
  readonly serverError: string | null;
  constructor(code: AuthSignInErrorCode, serverError: string | null = null) {
    super(
      serverError
        ? `Sign in failed: ${code} (${serverError})`
        : `Sign in failed: ${code}`
    );
    this.code = code;
    this.serverError = serverError;
  }

  readonly name = "AuthSignInError" as const;
}

export const isAuthCancelledError = (
  value: unknown
): value is AuthCancelledError =>
  typeof value === "object" &&
  value != null &&
  "name" in value &&
  value.name === "AuthCancelledError" &&
  "code" in value &&
  value.code === "cancelled";

export const isAuthSignInError = (value: unknown): value is AuthSignInError =>
  typeof value === "object" &&
  value != null &&
  "name" in value &&
  value.name === "AuthSignInError" &&
  "code" in value &&
  AUTH_SIGN_IN_ERROR_CODES.includes(value.code as AuthSignInErrorCode);
