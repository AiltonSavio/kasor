import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { YoursShelves } from "../src/components/YoursShelves";
import type { OwnedRow } from "../src/lib/yoursSections";
import { withData } from "./helpers/dataRoot";

const PUNCH = "PunchMint1111111111111111111111111111111111";
const NOW = 1_800_000_000n;
const at = (secondsFromNow: number) => new Date((Number(NOW) + secondsFromNow) * 1000);
const tokens = { [PUNCH]: { name: "Punch", symbol: "PUNCH", priceUsd: 0.003293 } };
const text = (html: string) =>
  html
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .replaceAll(" ", " ");

const heron: OwnedRow = {
  kind: "owned",
  card: "HeronCard111111111111111111111111111111111",
  name: "Moss Heron PSA 10",
  grade: "PSA 10",
  value: 12_230_000n,
  windowEndsAt: at(29 * 86_400 + 23 * 3600 + 60),
};

const draw = (cards: OwnedRow[], token: string | null = PUNCH) =>
  renderToStaticMarkup(
    withData(
      <YoursShelves
        shelves={[{ token, value: cards.reduce((s, c) => s + c.value, 0n), cards }]}
        tokens={tokens}
        now={NOW}
      />,
    ),
  );

describe("a shelf of Carla's Cards", () => {
  it("is headed by its token's name and what its Cards are worth", () => {
    expect(text(draw([heron]))).toMatch(/Punch \$12\.23/);
  });

  it("shows each Card's name, grade, value, about how much of the token it is worth and the time left to sell", () => {
    const t = text(draw([heron]));
    expect(t).toMatch(/Moss Heron PSA 10 \$12\.23 about 3,713 PUNCH 29d 23h left to sell/);
  });

  it("shows the token's icon after the amount, its ticker only as the icon's name", () => {
    const html = renderToStaticMarkup(
      withData(
        <YoursShelves
          shelves={[{ token: PUNCH, value: heron.value, cards: [heron] }]}
          tokens={{ [PUNCH]: { ...tokens[PUNCH], image: "https://coins.example/punch.png" } }}
          now={NOW}
        />,
      ),
    );
    expect(html).toContain(
      'about <span class="token-amount">3,713 <img class="token-icon" src="https://coins.example/punch.png" alt="PUNCH"/></span>',
    );
    expect(text(html)).not.toMatch(/3,713 PUNCH/);
  });

  it("names a Card as on its slab, without the set's year and number or a grade in its name", () => {
    const html = draw([
      { ...heron, name: "2024 #008 Moss Heron PSA 10", grade: "PSA 10" },
      { ...heron, card: "Other", name: "Moss Heron CGC 9", grade: undefined },
    ]);
    expect([...html.matchAll(/class="lit-name"[^>]*>([^<]*)</g)].map((m) => m[1])).toEqual([
      "Moss Heron",
      "Moss Heron",
    ]);
    expect([...html.matchAll(/class="lit-grade">([^<]*)</g)].map((m) => m[1])).toEqual(["PSA 10", "CGC 9"]);
  });

  it("opens the Card's screen from the Card", () => {
    expect(draw([heron])).toContain(`href="/cards/${heron.card}"`);
  });

  it("counts the last day down to the second and marks it", () => {
    const html = draw([{ ...heron, windowEndsAt: at(5 * 3600 + 42 * 60 + 4) }]);
    expect(text(html)).toContain("05:42:04 left to sell");
    expect(html).toContain('class="lit-time" data-state="last"');
  });

  it("says selling has closed once the window has ended", () => {
    expect(text(draw([{ ...heron, windowEndsAt: at(-10) }]))).toContain("Selling closed");
  });

  it("leaves out the token line on the USDC shelf and for a token with no price", () => {
    expect(text(draw([heron], null))).not.toContain("about");
    expect(
      text(
        renderToStaticMarkup(
          withData(
            <YoursShelves
              shelves={[{ token: PUNCH, value: heron.value, cards: [heron] }]}
              tokens={{ [PUNCH]: { name: "Punch", symbol: "PUNCH" } }}
              now={NOW}
            />,
          ),
        ),
      ),
    ).not.toContain("about");
  });

  it("shows a dash, not $0.00, for a Card with no buyback price", () => {
    expect(text(draw([{ ...heron, unpriced: true, value: 0n }]))).toMatch(/PSA 10 — /);
  });

  const many = (n: number) => Array.from({ length: n }, (_, i) => ({ ...heron, card: `Heron${i}` }));
  const drawn = (html: string) => html.split('lit-card"').length - 1;

  it("folds Carla's long shelf to six Cards with a button for the rest, and draws a short one whole", () => {
    const long = draw(many(41));
    expect(drawn(long)).toBe(6);
    expect(text(long)).toContain("Show all 41");
    expect(long).toContain('data-fold="all"');
    const short = draw(many(6));
    expect(drawn(short)).toBe(6);
    expect(short).not.toContain("Show all");
  });

  it("folds seven to nine Cards on a phone alone: all are drawn, and the CSS hides the fifth on", () => {
    const html = draw(many(8));
    expect(drawn(html)).toBe(8);
    expect(html).toContain('data-fold="phone"');
  });

  it("lights each Card's panel with that Card's own picture", () => {
    expect(draw([{ ...heron, imageUrl: "/slab-heron.webp" }])).toContain(
      "--lit-art:url(&quot;/slab-heron.webp&quot;)",
    );
  });
});
