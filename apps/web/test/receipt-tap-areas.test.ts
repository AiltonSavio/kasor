import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const css = readFileSync(new URL("../src/app/globals.css", import.meta.url), "utf8");
const rule = (selector: string) =>
  css.match(new RegExp(`\\n${selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")} \\{([^}]*)\\}`))?.[1] ?? "";
const px = (inset: string) => (inset.match(/inset: -(\d+(?:\.\d+)?)px 0;/) ?? [])[1];

describe("the receipt's small controls take taps on 44 px", () => {
  it("the Card's name: 21 px of text and at least 12 px more above and below", () => {
    expect(rule("button.rcpt-name")).toMatch(/position: relative;/);
    const after = rule("button.rcpt-name::after");
    expect(after).toMatch(/content: "";\s*position: absolute;/);
    expect(21 + 2 * Number(px(after))).toBeGreaterThanOrEqual(44);
  });

  it("the transaction row: 42 px and at least 1 px more above and below", () => {
    expect(rule(".rcpt-link")).toMatch(/position: relative;/);
    const after = rule(".rcpt-link::after");
    expect(after).toMatch(/content: "";\s*position: absolute;/);
    expect(42 + 2 * Number(px(after))).toBeGreaterThanOrEqual(44);
  });

  it("neither changes its look: no padding, margin or size is added for it", () => {
    expect(rule("button.rcpt-name")).not.toMatch(/padding|margin|height/);
    expect(rule(".rcpt-link")).toMatch(/padding: 11px 0;/);
  });
});
