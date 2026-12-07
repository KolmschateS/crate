import { describe, expect, it } from "vitest";
import { secretStatus } from "@/components/settings";

describe("secretStatus", () => {
  it("says checking while loading, then connected or not set", () => {
    expect(secretStatus(null, false)).toBe("Checking…");
    expect(secretStatus({ set: true }, false)).toBe("Connected");
    expect(secretStatus({ set: false }, false)).toBe("Not set");
  });
  it("says it could not check when the status request failed", () => {
    expect(secretStatus(null, true)).toBe("Couldn't check (error)");
  });
});
