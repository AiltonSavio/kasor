import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

it("styles bare headings of a game page weakly, so a screen's own headings win in any stylesheet order", () => {
  const css = readFileSync("src/components/tokens/games.css", "utf8");
  expect(css).toMatch(/:where\(\.games\) :is\(h1, h2\) \{/);
  expect(css.match(/^\s*\.games (?:h[1-6]|:is\(h[^)]*\))[^{]*\{/gm) ?? []).toEqual([]);
});
