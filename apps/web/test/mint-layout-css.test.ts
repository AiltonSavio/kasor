import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

const css = readFileSync("src/components/tokens/mint-store.css", "utf8");
it("starts the Showcase spotlight at its stage and keeps the thumbnail strip above it", () => {
  expect(css).toMatch(/\.tk-stage \.showcase-focus \.vault-beam\s*\{[^}]*top: 0;[^}]*height: 100%;/);
  expect(css).toMatch(/\.showcase-list\s*\{[^}]*position: relative;[^}]*z-index: 1;/);
});
it("keeps the name inside the Gallery selection button visible on phones", () => {
  expect(css).not.toMatch(/\.gallery-choice > :is\(span, strong\)\s*\{\s*display: none/);
});
it("wraps franchise chips without cutting off outlines or masking the last chip", () => {
  expect(css).toMatch(
    /\.tk-filters \.chips-row\s*\{[^}]*height: auto;[^}]*overflow: visible;[^}]*mask-image: none;/,
  );
  expect(css).toMatch(/\.tk-filters \.chips\s*\{[^}]*width: auto;[^}]*flex-wrap: wrap;[^}]*padding: 6px;/);
});
it("keeps Gallery offers sticky and lights selection with the page accent", () => {
  expect(css).toMatch(
    /\.gallery-sidebar \{[^}]*position: sticky;[^}]*top: [^;]+;[^}]*max-height: calc\(100dvh[^;]+;[^}]*overflow-y: auto;/,
  );
  expect(css).toMatch(
    /\.gallery-choice\[aria-pressed="true"\] \{[^}]*color: var\(--brass\);[^}]*box-shadow:/,
  );
  const global = readFileSync("src/app/globals.css", "utf8");
  expect(global).toMatch(
    /prefers-reduced-motion: no-preference\)[^{]*\{[^@]*\.pack-lift.selected,\s*\.gallery-choice:hover \.pack-lift \{\s*transform: translateY\(-5px\)/,
  );
  expect(global).toMatch(
    /\.gallery-choice:hover \.pack-img,\s*\.carousel[^{]*\.pack-img \{\s*filter: brightness/,
  );
});
it("gives Compare a full-row link, hover and separate 44px actions below the fan", () => {
  expect(css).toMatch(/\.compare-row:hover[^{}]*\{[^}]*background:/);
  expect(css).toMatch(/\.compare-choice::after \{[^}]*position: absolute;[^}]*inset: 0;/);
  expect(css).toMatch(/\.compare-action \.rip \{[^}]*min-height: 44px;/);
  expect(css).toMatch(/:has\(\.layout-compare\) \.tk-token \{[^}]*border-bottom: 0;/);
});
it("shows Gallery links on phones and suppresses only the balance explanation on compact offers", () => {
  expect(css).toMatch(/button\.gallery-choice \{\s*display: none/);
  expect(css).toMatch(/\.layout-compare \.balance-hint \{\s*display: none/);
  expect(css).toMatch(
    /@media \(max-width: 800px\) \{[^@]*\.layout-showcase \.balance-hint \{\s*display: none/,
  );
  expect(css).toMatch(/\.showcase-list \{[^}]*padding: 8px 6px;/);
});
it("keeps Showcase's phone offer ahead of the tall stage, with a reachable inside link", () => {
  expect(css).toMatch(
    /@media \(max-width: 800px\) \{[^@]*\.showcase-focus \{[^}]*display: flex;[^}]*flex-direction: column;/,
  );
  expect(css).toMatch(/\.showcase-focus \.pack-stage \{[^}]*order: 1;/);
  expect(css).toMatch(/\.showcase-focus \.inside \{[^}]*order: 2;/);
});
it("keeps Compare rows neutral except on hover and keyboard focus", () => {
  expect(css).not.toMatch(/\.compare-row\[data-active\]|\.layout-compare \.selected-odds/);
});
it("scrolls chips up to 600px with room at both ends and the filter outside the scroller", () => {
  const phone = css.split("@media (max-width: 600px) {").at(-1) ?? "";
  expect(phone).toMatch(/\.tk-filters \.chips-row \{[^}]*overflow-x: auto;[^}]*scroll-padding-inline: 6px;/);
  expect(phone).toMatch(/\.tk-filters \.chips \{[^}]*width: max-content;[^}]*flex-wrap: nowrap;/);
});
it("centres See inside in a 44px desktop Gallery target", () => {
  expect(css).toMatch(
    /\.gallery-action a \{[^}]*display: flex;[^}]*align-items: center;[^}]*min-height: 44px;/,
  );
});
it("keeps the payment block's own look inside the Gallery list", () => {
  const layoutRule = css.indexOf(":is(.layout-gallery, .layout-compare, .layout-showcase) strong {");
  const own = css.search(/\.shelf-recovery strong \{[^}]*font: inherit;[^}]*font-weight: 700;/);
  expect(own).toBeGreaterThan(layoutRule);
  expect(css).toMatch(/\.shelf-recovery \.explorer-icon:not\(:hover\) \{[^}]*color: var\(--steel\);/);
});
