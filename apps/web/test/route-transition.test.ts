import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { isBackLink, isPageLink } from "../src/lib/routeTransition";

const plain = {
  button: 0,
  metaKey: false,
  ctrlKey: false,
  shiftKey: false,
  altKey: false,
  defaultPrevented: false,
};
const here = { origin: "https://app.test", pathname: "/" };
const link = (href: string, extra = {}) => ({
  href,
  target: "",
  download: false,
  origin: new URL(href, here.origin).origin,
  ...extra,
});

describe("which clicks change the page with a transition", () => {
  it("a plain click on a link to another page of this site", () => {
    expect(isPageLink(plain, link("https://app.test/cards"), here)).toBe(true);
  });

  it("not a link to the same page, another site, a new tab or a download", () => {
    expect(isPageLink(plain, link("https://app.test/"), here)).toBe(false);
    expect(isPageLink(plain, link("https://explorer.solana.com/tx/1"), here)).toBe(false);
    expect(isPageLink(plain, link("https://app.test/cards", { target: "_blank" }), here)).toBe(false);
    expect(isPageLink(plain, link("https://app.test/cards", { download: true }), here)).toBe(false);
  });

  it("not a modified or already handled click", () => {
    for (const mod of [
      { button: 1 },
      { metaKey: true },
      { ctrlKey: true },
      { shiftKey: true },
      { defaultPrevented: true },
    ])
      expect(isPageLink({ ...plain, ...mod }, link("https://app.test/cards"), here)).toBe(false);
  });

  it("going back is a link marked as back", () => {
    expect(isBackLink({ ariaLabel: "Back to Your Cards", className: "back-arrow" })).toBe(true);
    expect(isBackLink({ ariaLabel: null, className: "link-btn" })).toBe(false);
  });
});

describe("the page transition", () => {
  const css = readFileSync(new URL("../src/app/globals.css", import.meta.url), "utf8");
  it("fades out in 200 ms and in over 320 ms; back takes 0.6x; reduced motion only cross-fades", () => {
    expect(css).toMatch(/::view-transition-old\(root\) \{\s*animation: vt-out var\(--dur-quick\)/);
    expect(css).toMatch(/::view-transition-new\(root\) \{\s*animation: vt-in var\(--dur-base\)/);
    expect(css).toMatch(/data-vt="back"\]::view-transition-old\(root\) \{\s*animation: vt-out-back 120ms/);
    expect(css).toMatch(
      /prefers-reduced-motion: reduce\) \{\s*::view-transition-old\(root\),[^{]*\{\s*animation: fade-out 120ms/,
    );
  });
});

describe("shared elements", () => {
  const css = readFileSync(new URL("../src/app/globals.css", import.meta.url), "utf8");
  const read = (p: string) => readFileSync(new URL(p, import.meta.url), "utf8");
  it("a pack and a Card's picture travel for 480 ms on the move curve, or cross-fade under reduced motion", () => {
    expect(css).toMatch(
      /::view-transition-group\(pack-art\),\s*::view-transition-group\(card-hero\) \{\s*animation-duration: var\(--dur-travel\);\s*animation-timing-function: var\(--ease-move\)/,
    );
    expect(css).toMatch(
      /::view-transition-group\(pack-art\),\s*::view-transition-group\(card-hero\) \{\s*animation-duration: 1ms/,
    );
  });

  it("the pack page and the Card's stage carry the names the previous page hands over", () => {
    expect(css).toMatch(/\.pack-page-art \{\s*view-transition-name: pack-art/);
    expect(css).toMatch(/\.stage-slab \{\s*view-transition-name: card-hero/);
    expect(read("../src/components/YoursList.tsx")).toMatch(/className="yours-thumb"\s+hero/);
    expect(read("../src/components/tokens/MintStore.tsx")).toContain('className="pack-page-art"');
  });
});
