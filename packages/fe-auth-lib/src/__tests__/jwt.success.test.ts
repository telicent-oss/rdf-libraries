import { decodeIdToken } from "../jwt";
import { buildIdToken, installTestEnv, resetTestEnv } from "./test-utils";

describe("happy path - decodeIdToken", () => {
  beforeEach(() => {
    installTestEnv();
  });

  afterEach(() => {
    resetTestEnv();
  });

  it("returns the claims from an id_token", () => {
    expect(decodeIdToken(buildIdToken())).toMatchObject({
      sub: "user-1",
      email: "user-1@telicent.localhost",
      preferred_name: "User One",
    });
  });

  it("decodes non-ASCII names", () => {
    const user = decodeIdToken(buildIdToken({ preferred_name: "Zoë 李" }));

    expect(user?.preferred_name).toBe("Zoë 李");
  });

  it("accepts an email the format rules would reject", () => {
    const user = decodeIdToken(buildIdToken({ email: "admin@telicent" }));

    expect(user?.email).toBe("admin@telicent");
  });
});
