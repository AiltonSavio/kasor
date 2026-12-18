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
