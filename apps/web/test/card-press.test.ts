import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const css = readFileSync(new URL("../src/app/globals.css", import.meta.url), "utf8");

describe("pressing a Card", () => {
  it("never shows the browser's grey tap rectangle: each pressable thing has its own press state", () => {
    expect(css).toMatch(/html,\s*body \{[^}]*-webkit-tap-highlight-color: transparent/);
  });

  it("sinks the Card in its row instead of shrinking the whole row inside its box", () => {
    const pressRule = css.match(/:is\(([^)]*)\):active:not\(:disabled\) \{\s*transform: scale\(0\.97\)/);
    expect(pressRule?.[1]).toBeDefined();
    expect(pressRule?.[1]).not.toContain(".yours-row");
    expect(css).toMatch(/\.yours-row:active \.yours-thumb,[^{]*\{\s*transform: scale\(0\.95\)/);
  });

  it("a long press on a Card's picture selects nothing", () => {
    expect(css).toMatch(/\.slab \{[^}]*user-select: none;[^}]*-webkit-touch-callout: none/);
  });
});
