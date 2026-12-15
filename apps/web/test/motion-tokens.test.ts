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
    expect(css).toMatch(/\.btn \{[^}]*transition:[^}]*background-color 160ms/);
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

describe("lists and changed figures", () => {
  it("rows of a list rise in 40 ms apart, the first six, all at once under reduced motion", () => {
    expect(css).toMatch(
      /\.stagger > \* \{\s*animation: panel-in var\(--dur-base\) var\(--ease-out\) backwards/,
    );
    for (const [n, ms] of [
      [2, 40],
      [3, 80],
      [4, 120],
      [5, 160],
    ])
      expect(css).toMatch(new RegExp(`\\.stagger > :nth-child\\(${n}\\) \\{\\s*animation-delay: ${ms}ms`));
    expect(css).toMatch(/\.stagger > :nth-child\(n \+ 6\) \{\s*animation-delay: 200ms/);
    expect(css).toMatch(
      /\.stagger > \* \{\s*animation-name: content-in;\s*animation-duration: 120ms;\s*animation-delay: 0ms/,
    );
  });

  it("the lists that stagger are Your Cards, its shelves, its Sold rows and the prediction events", () => {
    const read = (p: string) => readFileSync(new URL(p, import.meta.url), "utf8");
    expect(read("../src/components/YoursList.tsx")).toContain("yours-card stagger");
    expect(read("../src/components/YoursShelves.tsx")).toContain("shelf-cards stagger");
    expect(read("../src/components/YoursHistory.tsx")).toContain("yours-card stagger");
    expect(read("../src/components/PredictionPanel.tsx")).toContain("predict-rows stagger");
  });

  it("a rolled figure flashes a brass wash for 600 ms, and not under reduced motion", () => {
    expect(css).toMatch(/\.num-flash \{\s*border-radius: 4px;\s*animation: num-flash 600ms/);
    expect(css).toMatch(/prefers-reduced-motion: reduce\) \{\s*\.num-flash \{\s*animation: none/);
  });
});

describe("pending, success and error", () => {
  it("a pending button keeps its size and turns a ring over 800 ms, still under reduced motion, with no dots left; the check draws in 200 ms", () => {
    expect(css).toMatch(/\.btn-ring \{[^}]*animation: btn-spin 800ms linear infinite/);
    expect(css).toMatch(/prefers-reduced-motion: reduce\) \{\s*\.btn-ring \{\s*animation: none/);
    expect(css).not.toMatch(/pending-dot|pending-pulse/);
    expect(css).toMatch(/\.check-path \{[^}]*animation: check-draw var\(--dur-quick\)/);
  });

  it("a failed action's primary button gets a red ring and one 240 ms shake, only colour under reduced motion", () => {
    expect(css).toMatch(
      /:has\(> \.error\[role="alert"\]\) > \.btn\.primary \{\s*outline: 2px solid var\(--error\);\s*outline-offset: 2px;\s*animation: shake 240ms/,
    );
    expect(css).toMatch(
      /prefers-reduced-motion: reduce\) \{[\s\S]*?:has\(> \.error\[role="alert"\]\) > \.btn\.primary \{\s*animation: none/,
    );
  });

  it("the ticker ring stops while hidden or off screen", () => {
    expect(css).toMatch(/\.ring-paused \.ring-spin \{\s*animation-play-state: paused/);
  });
});
