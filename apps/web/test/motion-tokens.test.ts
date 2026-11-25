import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const css = readFileSync(new URL("../src/app/globals.css", import.meta.url), "utf8");

describe("the motion tokens", () => {
  it("names the four durations and the move curve", () => {
    for (const [name, value] of [
      ["--dur-press", "120ms"],
      ["--dur-quick", "200ms"],
      ["--dur-base", "320ms"],
      ["--dur-travel", "480ms"],
    ])
      expect(css).toContain(`${name}: ${value};`);
    expect(css).toContain("--ease-move: cubic-bezier(0.77, 0, 0.175, 1);");
  });

  it("never transitions everything and never eases in", () => {
    expect(css).not.toMatch(/transition:\s*all\b/);
    expect(css).not.toMatch(/[\s:]ease-in(?!-out)\b/);
    expect(css).not.toMatch(/cubic-bezier\(0\.4, 0, 1, 1\)/);
  });

  it("scales a pressed control and drops the scale under reduced motion", () => {
    expect(css).toMatch(/:active:not\(\s*:disabled\s*\) \{\s*transform: scale\(0\.97\)/);
    expect(css).toMatch(
      /prefers-reduced-motion: reduce\) \{\s*:is\([^)]*\):active:not\(\s*:disabled\s*\) \{\s*transform: none/,
    );
  });

  it("cross-fades a disabled primary instead of snapping it", () => {
    expect(css).toMatch(/\.btn,\s*\.pill \{[^}]*transition:[^}]*opacity 160ms/);
  });
});
