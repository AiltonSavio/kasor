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

describe("panels and steps that arrive", () => {
  it("fade in and rise 8 px, only after a switch, and never delay an error", () => {
    expect(css).toMatch(
      /\.panel-anim > :not\(:first-child, \.error, \.amount-note\) \{\s*animation: panel-in var\(--dur-quick\)/,
    );
    expect(css).toMatch(/@keyframes panel-in \{\s*from \{\s*opacity: 0;\s*transform: translateY\(8px\)/);
    const ticket = readFileSync(new URL("../src/components/TradeTicket.tsx", import.meta.url), "utf8");
    expect(ticket).toContain('switched ? "ticket-controls panel-anim" : "ticket-controls"');
  });

  it("under reduced motion they fade without moving", () => {
    expect(css).toMatch(/animation-name: content-in;\s*animation-duration: 120ms/);
  });
});

describe("the amount slider", () => {
  it("swells its thumb while held, not under reduced motion", () => {
    expect(css).toMatch(
      /\.amount-slider:active:not\(:disabled\)::-webkit-slider-thumb \{\s*transform: scale\(1\.15\)/,
    );
    expect(css).toMatch(
      /prefers-reduced-motion: reduce\) \{\s*\.amount-slider:active:not\(:disabled\)::-webkit-slider-thumb,\s*\.amount-slider:active:not\(:disabled\)::-moz-range-thumb \{\s*transform: none/,
    );
  });
});

describe("dropdowns, popovers and toasts", () => {
  it("grow out of their button in 200 ms and leave in 120 ms", () => {
    expect(css).toMatch(/\.menu \{\s*transform-origin: top right;\s*animation: pop-in var\(--dur-quick\)/);
    expect(css).toMatch(/\.menu\.closing,\s*\.info-pop\.closing \{\s*animation: pop-out 120ms/);
  });

  it("toasts rise 12 px in 200 ms and leave in 150 ms, fading only under reduced motion", () => {
    expect(css).toMatch(/animation: toast-in var\(--dur-quick\) var\(--ease-out\)/);
    expect(css).toMatch(/\.toast\.leaving \{\s*animation: toast-out 150ms/);
    expect(css).toMatch(/\.toast \{\s*animation-name: content-in/);
  });
});
