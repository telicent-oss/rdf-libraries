import { decodeIdToken } from "../jwt";
import {
  buildIdToken,
  buildJwt,
  installTestEnv,
  resetTestEnv,
} from "./test-utils";

describe("failure path - decodeIdToken", () => {
  beforeEach(() => {
    installTestEnv();
  });

  afterEach(() => {
    resetTestEnv();
  });

  it.each([
    ["an empty string", ""],
    ["a string with no dots", "not-a-jwt"],
    ["a payload that is not JSON", "header.bm9wZQ.sig"],
    ["claims missing email", buildIdToken({ email: undefined })],
    ["an empty claims object", buildJwt({})],
  ])("returns null for %s", (_label, token) => {
    expect(decodeIdToken(token)).toBeNull();
  });
});
