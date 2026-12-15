import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { files, SRC_ROOT, withoutComments } from "./helpers/source-words";

// A screen once printed "9,256.162109 TWO": the figure with every decimal, then the ticker. An amount of a token is
// shown one way, `<TokenAmount amount decimals token />` (components/TokenAmount.tsx): the figure from `tokenFigure`,
// then the token's icon, the ticker as the icon's name. A line that writes a ticker after a figure, or formats a token
// figure for itself, goes around it.

/** Something interpolated, then a token's ticker interpolated after a space: `{spend} {token.symbol}`. */
const FIGURE_THEN_TICKER = /\}\s+\$?\{[^{}]*\b(symbol|sym)\b[^{}]*\}/;
const FORMATS_A_FIGURE = /\btokenFigure\(/;

const THE_COMPONENT = "src/components/TokenAmount.tsx";
const THE_FORMATTER = "src/lib/tokenAmount.ts";

/** A figure with no ticker beside it, in a row its token's mark and ticker already name. */
const FIGURE_ALONE = ["src/components/TokenPaySheet.tsx"];

/** Lines still going around the component, each with what clears it. Empty once they are cleared. */
const KEPT: { at: string; why: string }[] = [
  {
    at: "src/lib/checkout/sellFor.ts",
    why: 'the Sell button\'s "about 1,634,000 BONK": the button is being rebuilt to draw the amount with TokenAmount',
  },
];

const lines = () =>
  files(SRC_ROOT).flatMap((path) => {
    const file = path.replace(SRC_ROOT, "src/");
    return withoutComments(readFileSync(path, "utf8"))
      .split("\n")
      .map((line, i) => ({ file, at: `${file}:${i + 1}`, line }));
  });

const hits = (pattern: RegExp, allowed: string[]) =>
  lines()
    .filter(({ file, line }) => pattern.test(line) && !allowed.includes(file))
    .map(({ at, line }) => `${at}: ${line.trim().slice(0, 100)}. Draw it with <TokenAmount />.`);

describe("an amount of a token is shown through TokenAmount", () => {
  const kept = KEPT.map((k) => k.at);

  it("no line writes a ticker after a figure", () => {
    expect(hits(FIGURE_THEN_TICKER, kept)).toEqual([]);
  });

  it("only the component formats a token figure", () => {
    expect(hits(FORMATS_A_FIGURE, [THE_COMPONENT, THE_FORMATTER, ...FIGURE_ALONE, ...kept])).toEqual([]);
  });

  it("every kept file still goes around the component, or leaves the list", () => {
    const still = new Set(
      lines()
        .filter(({ line }) => FIGURE_THEN_TICKER.test(line) || FORMATS_A_FIGURE.test(line))
        .map(({ file }) => file),
    );
    expect(kept.filter((file) => !still.has(file))).toEqual([]);
  });

  it("catches the line that started it", () => {
    // biome-ignore lint/suspicious/noTemplateCurlyInString: source text under test
    expect(FIGURE_THEN_TICKER.test("return `${whole}.${fraction} ${symbol}`;")).toBe(true);
    expect(FIGURE_THEN_TICKER.test("about {about.toLocaleString()} {known.symbol}")).toBe(true);
    expect(FIGURE_THEN_TICKER.test("<strong>{t.symbol}</strong>")).toBe(false);
  });
});
