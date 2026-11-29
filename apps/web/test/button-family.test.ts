import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// Ticket 48: one way to make a button. Every button, chip and button-like control is drawn by components/Button.tsx and styled
// by the block of globals.css between the two button-family markers. These checks fail when a screen draws its own.

const root = new URL("../src/", import.meta.url).pathname;
const css = readFileSync(join(root, "app/globals.css"), "utf8");
const family = /\/\* button-family:start \*\/[\s\S]*?\/\* button-family:end \*\//;
const outside = css.replace(family, "");

/** A class that names a button, chip or segmented control. Dots, sliders and tags are not buttons. */
const BUTTONISH =
  /(^|[\s,>+~(:])\.(btn|btn-[\w-]+|[\w-]+-btn|button|pill|chip|seg-c|segmented-c|quick-pick|outcome-btn|answer-key|market-chip|dialog-x|back-arrow|info-btn|story-x|story-back|card-lightbox-close)(?![\w-])/;

const rules = [...outside.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => ({
  selector: (m[1] ?? "").split("*/").pop()?.trim() ?? "",
  body: m[2] ?? "",
}));

const USE =
  "Draw it with <Button> from components/Button.tsx (a variant and a size), not with a class of its own.";

describe("one button family (ticket 48)", () => {
  it("has the family's block in globals.css", () => {
    expect(css).toMatch(family);
  });

  it("no button class outside the component has a gradient fill", () => {
    const bad = rules.filter(
      (r) => BUTTONISH.test(r.selector) && /background(-image)?:[^;]*linear-gradient\(/.test(r.body),
    );
    expect(
      bad.map((r) => r.selector),
      `A button with a linear-gradient. ${USE}`,
    ).toEqual([]);
  });

  it("no button class outside the component is a pill or a circle", () => {
    const bad = rules.filter(
      (r) =>
        BUTTONISH.test(r.selector) && /border-radius:\s*(999px|9999px|50%|var\(--radius-pill\))/.test(r.body),
    );
    expect(
      bad.map((r) => r.selector),
      `A button with a 999px or 50% radius. ${USE}`,
    ).toEqual([]);
  });

  it("the family itself has no gradient, no pill and no shadow", () => {
    const block = css.match(family)?.[0] ?? "";
    expect(block).not.toMatch(/linear-gradient|box-shadow|radius-pill|999px|border-radius:\s*50%/);
  });
});

function tsxFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return tsxFiles(path);
    return path.endsWith(".tsx") ? [path] : [];
  });
}

const LEGACY = new Set(["btn", "btn-quiet", "btn-long", "btn-short", "link-btn", "pill", "chip"]);

describe("no screen writes a button class by hand", () => {
  it.each(tsxFiles(root).filter((f) => !f.endsWith("components/Button.tsx")))("%s", (file) => {
    const text = readFileSync(file, "utf8");
    const used = [...text.matchAll(/class(?:Name)?=(?:"([^"]*)"|\{([^}]*)\})/g)]
      .filter((m) => !(m[2] ?? "").includes("buttonClass("))
      .flatMap((m) => (m[1] ?? m[2] ?? "").split(/[^\w-]+/))
      .filter((t) => LEGACY.has(t));
    expect(used, `A hand-written button class. ${USE}`).toEqual([]);
  });
});
