import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { files, SRC_ROOT, withoutComments } from "./helpers/source-words";

// A screen once printed "9,256.162109 TWO": the figure with every decimal, then the ticker. An amount of a token is
// shown one way, `<TokenAmount amount decimals token />` (components/TokenAmount.tsx): the figure from `tokenFigure`,
// then the token's icon, the ticker as the icon's name. Source that writes a ticker after a figure, or formats a token
// figure for itself, goes around it.

/** Something interpolated, then a token's ticker after a space: `{spend} {token.symbol}`, `${n} ${symbol}`, `{fee} SOL`. */
const FIGURE_THEN_TICKER =
  /\}\s+(?:\$?\{[^{}]*\.(?:symbol|ticker)\s*\}|\$?\{\s*(?:symbol|sym|ticker)\s*\}|(?:SOL|BONK)\b)/g;
const FORMATS_A_FIGURE = /\btokenFigure\(/g;

const THE_COMPONENT = "src/components/TokenAmount.tsx";
const THE_FORMATTER = "src/lib/tokenAmount.ts";

/** A figure with no ticker beside it, in a row its token's mark and ticker already name: the pay sheet's wallet list. */
const FIGURE_ALONE = '<span className="tp-amount">{tokenFigure(';

/** The market operator's log of what its wallet holds: read in a terminal, never drawn on a screen. */
const NOT_A_SCREEN = ["src/server/pm-funds.ts"];

/** Files still going around the component, each with what clears it. Empty once they are cleared. */
const KEPT: { file: string; why: string }[] = [
  {
    file: "src/lib/checkout/sellFor.ts",
    why: 'the Sell button\'s "about 1,634,000 BONK": the button is being rebuilt to draw the amount with TokenAmount',
  },
];

/** A file as one line: JSX's `{" "}` and line breaks read as the single space they draw. */
const flat = (source: string) => withoutComments(source).replaceAll('{" "}', " ").replace(/\s+/g, " ");

const found = (pattern: RegExp, source: string) =>
  [...flat(source).replaceAll(FIGURE_ALONE, "").matchAll(pattern)].map((m) =>
    flat(source).slice(Math.max(0, (m.index ?? 0) - 40), (m.index ?? 0) + m[0].length),
  );

const hits = (pattern: RegExp, allowed: string[]) =>
  files(SRC_ROOT).flatMap((path) => {
    const file = path.replace(SRC_ROOT, "src/");
    if (allowed.includes(file)) return [];
    return found(pattern, readFileSync(path, "utf8")).map(
      (at) => `${file}: …${at}. Draw it with <TokenAmount />.`,
    );
  });

describe("an amount of a token is shown through TokenAmount", () => {
  const kept = KEPT.map((k) => k.file);

  it("no source writes a ticker after a figure", () => {
    expect(hits(FIGURE_THEN_TICKER, [...NOT_A_SCREEN, ...kept])).toEqual([]);
  });

  it("only the component formats a token figure", () => {
    expect(hits(FORMATS_A_FIGURE, [THE_COMPONENT, THE_FORMATTER, ...kept])).toEqual([]);
  });

  it("every kept file still goes around the component, or leaves the list", () => {
    const cleared = kept.filter((file) => {
      const source = readFileSync(`${SRC_ROOT}${file.replace(/^src\//, "")}`, "utf8");
      return found(FIGURE_THEN_TICKER, source).length + found(FORMATS_A_FIGURE, source).length === 0;
    });
    expect(cleared).toEqual([]);
  });

  it.each([
    // biome-ignore lint/suspicious/noTemplateCurlyInString: source text under test
    ["the line that started it", "return `${whole}.${fraction} ${symbol}`;"],
    ["a ticker from the token", "about {about.toLocaleString()} {known.symbol}"],
    ["a line Biome wrapped", 'about {figure}{" "}\n              {token.symbol}'],
    // biome-ignore lint/suspicious/noTemplateCurlyInString: source text under test
    ["a ticker written out", "value: `${q.feeLamports / 1e9} SOL`"],
    ["a figure formatted beside the component", "<dd>{tokenFigure(units, 6)}</dd>"],
  ])("catches %s", (_, source) => {
    expect(found(FIGURE_THEN_TICKER, source).length + found(FORMATS_A_FIGURE, source).length).toBeGreaterThan(
      0,
    );
  });

  it.each([
    ["a token named by its ticker", "<strong>{t.symbol}</strong>"],
    // biome-ignore lint/suspicious/noTemplateCurlyInString: source text under test
    ["a sentence that names the token", "`Swap ${token.symbol} and ${verb}`"],
    [
      "the pay sheet's wallet row",
      '<span className="tp-amount">{tokenFigure(BigInt(t.amount), t.decimals)}</span>',
    ],
  ])("lets through %s", (_, source) => {
    expect(found(FIGURE_THEN_TICKER, source).length + found(FORMATS_A_FIGURE, source).length).toBe(0);
  });
});
