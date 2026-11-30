import { describe, expect, it } from "vitest";
import { readMayLand } from "@/lib/readLanding";

describe("a read of the Card while the wait is on screen (QA P17)", () => {
  it("may not swap in the live Card, so the result and its plate are seen", () => {
    expect(readMayLand({ kind: "loan" }, true)).toBe(false);
    expect(readMayLand({ kind: "sold" }, true)).toBe(false);
  });
  it("lands as usual with no wait on screen", () => {
    expect(readMayLand({ kind: "loan" }, false)).toBe(true);
  });
  it("may still refresh the Card's own screen under the wait", () => {
    expect(readMayLand({ kind: "owned" }, true)).toBe(true);
  });
});
