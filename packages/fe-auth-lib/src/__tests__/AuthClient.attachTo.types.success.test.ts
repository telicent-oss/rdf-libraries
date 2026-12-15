import axios from "axios";

import { AuthClient } from "../AuthClient";
import { createConfig } from "./test-utils";

// ts-jest type-checks this file, so the suite fails to compile if a real
// axios instance stops fitting attachTo.
describe("happy path - AuthClient.attachTo types", () => {
  it("accepts a real axios instance", () => {
    const client = new AuthClient(createConfig());

    const detach = client.attachTo(axios.create());

    expect(detach).toEqual(expect.any(Function));
    detach();
  });
});
