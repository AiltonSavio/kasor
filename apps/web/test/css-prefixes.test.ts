import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const css = readFileSync(new URL("../src/app/globals.css", import.meta.url), "utf8");

describe("prefixes are left to the CSS build", () => {
  it("never writes -webkit-backdrop-filter: next to the standard one, the build keeps only the prefix and Chrome blurs nothing", () => {
    // Seen in round 21: the header's Your Cards chip and the wait's blurred page had no blur at all in Chrome.
    expect(css).not.toMatch(/-webkit-backdrop-filter/);
  });
});
