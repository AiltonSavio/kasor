import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";

const css = readFileSync(new URL("../src/app/globals.css", import.meta.url), "utf8");

describe("prefixes are left to the CSS build", () => {
  it("never writes -webkit-backdrop-filter: next to the standard one, the build keeps only the prefix and Chrome blurs nothing", () => {
    expect(css).not.toMatch(/-webkit-backdrop-filter/);
  });
});

describe("red means a loss, nothing else", () => {
  it("the amount slider fills in brass, and no coral is left from the old look", () => {
    expect(css).not.toMatch(/--coral/);
    expect(css).toMatch(/\.amount-slider::-webkit-slider-runnable-track \{[^}]*var\(--brass\) var\(--fill\)/);
    expect(css).toMatch(/\.amount-slider::-moz-range-progress \{[^}]*background: var\(--brass\)/);
  });
});

describe("the built CSS blurs on every browser the app targets", () => {
  // The same transform the build runs: Next's own Lightning CSS with Next's default browser targets (which include Safari 16.4,
  // so an iPhone on iOS 17 needs the prefix). The whole \`next build\` is not run here; this is the step that writes prefixes.
  const fromNext = createRequire(require.resolve("next/package.json"));
  const lightning = fromNext("lightningcss") as {
    transform: (o: { filename: string; code: Buffer; minify: boolean; targets: unknown }) => { code: Buffer };
    browserslistToTargets: (browsers: string[]) => unknown;
  };
  const browsers: string[] = fromNext("next/dist/shared/lib/modern-browserslist-target.js");
  const built = lightning
    .transform({
      filename: "globals.css",
      code: Buffer.from(css),
      minify: false,
      targets: lightning.browserslistToTargets(browsers),
    })
    .code.toString();
  const rule = (selector: string) => {
    const at = built.indexOf(`${selector} {`);
    return at < 0 ? "" : built.slice(at, built.indexOf("}", at));
  };

  it("targets a Safari that still needs the prefix", () => {
    expect(browsers.some((b) => /^safari 1[0-7]/.test(b))).toBe(true);
  });

  it.each([".card-wait"])("%s keeps both the standard blur and Safari's prefixed one", (selector) => {
    expect(rule(selector)).toMatch(/-webkit-backdrop-filter: blur/);
    expect(rule(selector)).toMatch(/[^-]backdrop-filter: blur/);
  });
});

describe("the wait over a phone browser whose bars come and go", () => {
  const rule = (selector: string) => {
    const at = css.indexOf(`${selector} {`);
    return at === -1 ? "" : css.slice(at, css.indexOf("}", at));
  };
  it("the layer covers the largest screen, so a scrolled page that hid the bars shows nothing under it (ticket 175)", () => {
    expect(rule(".card-wait")).toMatch(/inset: 0 0 auto;/);
    expect(rule(".card-wait")).toMatch(/height: 100lvh/);
    expect(rule(".card-wait")).not.toMatch(/overflow/);
  });
  it("its column scrolls within the small viewport, so with the bars showing no button runs under them (defect 7)", () => {
    expect(rule(".card-wait-column")).toMatch(/height: 100svh/);
    expect(rule(".card-wait-column")).toMatch(/overflow-y: auto/);
  });
  it("its actions stay on screen, above the home indicator", () => {
    expect(rule(".card-wait-actions")).toMatch(/position: sticky/);
    expect(rule(".card-wait-actions")).toMatch(/safe-area-inset-bottom/);
  });
});
