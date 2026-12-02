// One header on every route, in one order (Ailton, 2026-11-26: on the pack page the wallet stood left of Your Cards, because a
// pack-page rule reordered the header's items in CSS and the wallet's menu was not the element it named).
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const css = readFileSync(new URL("../src/app/globals.css", import.meta.url), "utf8");
const rules = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => ({
  sel: (m[1] ?? "").trim(),
  body: m[2] ?? "",
}));

describe("the header's order is the order SiteHeader writes", () => {
  it("no CSS rule reorders a header item", () => {
    const header =
      /\.site-header|\.links\b|\.pill\b|\.account-menu|\.header-nav|\.header-link|\.tabbar|\.header-rip|\.wordmark/;
    const reorders = rules
      .filter((r) => header.test(r.sel) && /(^|;|\s)order\s*:/.test(r.body))
      .map((r) => r.sel);
    expect(reorders).toEqual([]);
  });

  it("every screen renders the one SiteHeader, never its own", () => {
    for (const file of ["PackScreen.tsx", "PackDetailScreen.tsx", "CardScreen.tsx", "CardsScreen.tsx"]) {
      const src = readFileSync(new URL(`../src/components/${file}`, import.meta.url), "utf8");
      expect(src).toContain("<SiteHeader");
      expect(src).not.toMatch(/<header\b/);
    }
  });
});

describe("one page column for every screen", () => {
  it("the main page and every other screen share the same width rule", () => {
    expect(css).toMatch(
      /\.page,\s*\.packs-screen \{[^}]*max-width: var\(--page-max\);[^}]*padding-left: var\(--page-pad\);/,
    );
    const widths = rules.filter(
      (r) => /^\.(page|packs-screen|pack-page)\b/.test(r.sel) && /max-width:\s*\d/.test(r.body),
    );
    expect(widths.map((r) => r.sel)).toEqual([]);
  });
});
