import { createCodeChallenge, randomString } from "../pkce";
import {
  installCryptoMock,
  installTestEnv,
  resetTestEnv,
} from "./test-utils";

describe("happy path - pkce", () => {
  beforeEach(() => {
    installTestEnv();
  });

  afterEach(() => {
    resetTestEnv();
  });

  it("makes URL-safe random strings with no padding", () => {
    installCryptoMock({ fillByte: 0xfb });

    // 0xfb 0xfb 0xfb is "+/v7" in plain base64.
    expect(randomString(3)).toBe("-_v7");
    expect(randomString(1)).toBe("-w");
  });

  it("hashes the verifier with SHA-256", async () => {
    const { mockDigest } = installCryptoMock({ digestBytes: [1, 2, 3] });

    await expect(createCodeChallenge("verifier")).resolves.toBe("AQID");
    const [algorithm, data] = mockDigest.mock.calls[0];
    expect(algorithm).toBe("SHA-256");
    expect(Array.from(data)).toEqual(Array.from(Buffer.from("verifier")));
  });
});
