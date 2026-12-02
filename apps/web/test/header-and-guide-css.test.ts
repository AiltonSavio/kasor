import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// QA S1, S9, P12, P16 (2026-11-30): the rules behind four layout findings, read from globals.css. Their measurements
// (placeholder against real button, Next's box on every step) were taken in a browser; these keep the rules from drifting back.

const css = readFileSync(new URL("../src/app/globals.css", import.meta.url), "utf8");
const guide = readFileSync(new URL("../src/components/GuideProvider.tsx", import.meta.url), "utf8");
const selectors = [...css.matchAll(/(?:^|\})\s*([^{}@][^{}]*)\{/g)].flatMap((m) =>
  (m[1] ?? "").split(",").map((s) => s.trim()),
);

describe("S1: the held header", () => {
  it("writes the wallet address only into the wallet placeholder, a held button, never into a link", () => {
    const withText = selectors.filter((s) => /header-hold/.test(s) && /::before$/.test(s));
    expect(withText.length).toBeGreaterThan(0);
    for (const s of withText) expect(s, s).toContain(".btn.header-hold");
  });
});

describe("P16: the header buttons share one text colour", () => {
  it("no `.links a` rule recolours a header button", () => {
    expect(selectors.filter((s) => /^\.links a$/.test(s))).toEqual([]);
  });
});

describe("S9: Next stays in one place", () => {
  it("Back is drawn on every step, hidden and out of reach on step 1, so it keeps its room", () => {
    expect(guide).toMatch(/className="story-back"[^>]*inert=\{s\.index === 0\}/);
    expect(guide).not.toMatch(/s\.index > 0 \? \(\s*<button[^>]*story-back/);
    expect(css).toMatch(/\.story-back\[inert\]\s*\{\s*visibility:\s*hidden;/);
  });

  it("says nothing of Next moving on purpose", () => {
    expect(css).not.toMatch(/Next takes the whole row/);
  });
});

describe("P14: Next stays near the content on a tall screen", () => {
  it("gives the content one fixed height and centres the whole group", () => {
    expect(css).toMatch(
      /@media \(min-height: 900px\) \{\s*dialog\.story\[open\] \{\s*grid-template-rows: auto minmax\(0, 720px\) auto;\s*align-content: center;/,
    );
  });
});

describe("P12: the carousel dots have a 44 px tap area", () => {
  it("each dot has a pseudo-element 44 px tall, divided by the dot's scale", () => {
    expect(css).toMatch(/\.dot::after \{[^}]*height: calc\(44px \/ var\(--ds\)\)/);
    expect(css).toMatch(/\.dot\.small \{\s*--ds: 0\.7;\s*transform: scale\(0\.7\)/);
    expect(css).toMatch(/\.dot\.tiny \{\s*--ds: 0\.45;\s*transform: scale\(0\.45\)/);
  });
});
