import {
  AuthCancelledError,
  AuthSignInError,
  isAuthCancelledError,
  isAuthSignInError,
} from "../errors";

describe("happy path - auth errors", () => {
  it("sets name, code, reason and message on AuthCancelledError", () => {
    const error = new AuthCancelledError("userChanged");

    expect({
      name: error.name,
      code: error.code,
      reason: error.reason,
      message: error.message,
      isError: error instanceof Error,
    }).toEqual({
      name: "AuthCancelledError",
      code: "cancelled",
      reason: "userChanged",
      message: "Request cancelled: userChanged",
      isError: true,
    });
  });

  it("sets name, code and message on AuthSignInError", () => {
    const error = new AuthSignInError("popupBlocked");

    expect({
      name: error.name,
      code: error.code,
      serverError: error.serverError,
      message: error.message,
      isError: error instanceof Error,
    }).toEqual({
      name: "AuthSignInError",
      code: "popupBlocked",
      serverError: null,
      message: "Sign in failed: popupBlocked",
      isError: true,
    });
  });

  it("keeps the auth server's error word on AuthSignInError", () => {
    const error = new AuthSignInError("accountInactive", "access_denied");

    expect({
      code: error.code,
      serverError: error.serverError,
      message: error.message,
    }).toEqual({
      code: "accountInactive",
      serverError: "access_denied",
      message: "Sign in failed: accountInactive (access_denied)",
    });
  });

  it("accepts a real AuthCancelledError and a plain object of the same shape", () => {
    expect(isAuthCancelledError(new AuthCancelledError("signedOut"))).toBe(true);
    expect(
      isAuthCancelledError({ name: "AuthCancelledError", code: "cancelled" })
    ).toBe(true);
  });

  it.each([
    "popupBlocked",
    "popupClosed",
    "accountInactive",
    "consentRequired",
    "exchangeFailed",
    "network",
    "storageBlocked",
  ] as const)("accepts an AuthSignInError with code %s", (code) => {
    expect(isAuthSignInError(new AuthSignInError(code))).toBe(true);
    expect(isAuthSignInError({ name: "AuthSignInError", code })).toBe(true);
  });

  it.each([
    ["null", null],
    ["undefined", undefined],
    ["a string", "AuthCancelledError"],
    ["a plain Error", new Error("x")],
    ["the right name with no code", { name: "AuthCancelledError" }],
    ["the right name with a wrong code", { name: "AuthCancelledError", code: "nope" }],
    ["an AuthSignInError", new AuthSignInError("network")],
  ])("isAuthCancelledError rejects %s", (_label, value) => {
    expect(isAuthCancelledError(value)).toBe(false);
  });

  it.each([
    ["null", null],
    ["undefined", undefined],
    ["a string", "AuthSignInError"],
    ["a plain Error", new Error("x")],
    ["the right name with no code", { name: "AuthSignInError" }],
    ["the right name with a wrong code", { name: "AuthSignInError", code: "nope" }],
    ["an AuthCancelledError", new AuthCancelledError("signedOut")],
  ])("isAuthSignInError rejects %s", (_label, value) => {
    expect(isAuthSignInError(value)).toBe(false);
  });
});
