import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { TradeTicket } from "../src/components/TradeTicket";
import { drawLimit, PERPS_MIN_COLLATERAL, perpsRange, SPEC_LIMITS } from "../src/lib/borrow";
import type { Reveal } from "../src/lib/flow";
import { buildIncreaseRequest } from "../src/lib/jupiter";
import { devChoices } from "../src/lib/predict/devData";
import { betRange } from "../src/lib/predict/view";

const text = (html: string) =>
  html
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();

// Ailton's pull: insured $12.75, bought back at 85% ($10.84), of which 75% can be borrowed: $8.13.
const small: Reveal = {
  packType: "pokemon_25",
  buyback: 10_840_000n,
  buybackEndsAt: new Date(Date.now() + 3 * 86_400_000),
  card: {
    address: "So11111111111111111111111111111111111111112",
    name: "Nidorino",
    imageUrl: "/x.webp",
    insuredValue: 12.75,
    rarity: "Common",
  },
};
const ticket = (cannotBorrow?: string, reveal = small) =>
  text(
    renderToStaticMarkup(
      <TradeTicket
        reveal={reveal}
        cannotBorrow={cannotBorrow}
        limits={SPEC_LIMITS}
        busy={false}
        error={undefined}
        onBorrow={() => {}}
        onBack={() => {}}
      />,
    ),
  );

describe("the smallest Loan is $5; a perp trade still needs $10", () => {
  it("shows the allowance refusal without quoting a Draw or a trade funded by it", () => {
    const refusal =
      "Collector Crypt cannot buy this Card back through our route right now, so we cannot lend against it. Keep and Sell still work.";
    const words = ticket(refusal, { ...small, buyback: 51_000_000n });
    expect(words).toContain(refusal);
    expect(words).not.toMatch(/Borrow up to|Amount to borrow|you borrow stays in your wallet/i);
  });

  it("the spec's smallest Draw is $5", () => {
    expect(SPEC_LIMITS.minDraw).toBe(5_000_000n);
    expect(drawLimit(small.buyback, SPEC_LIMITS).range).toEqual({ min: 5_000_000n, max: 8_130_000n });
  });

  it("the Perps tab floors at $10 whatever the Config's smallest, and has no range under it", () => {
    expect(PERPS_MIN_COLLATERAL).toBe(10_000_000n);
    expect(perpsRange({ min: 5_000_000n, max: 38_250_000n })).toEqual({ min: 10_000_000n, max: 38_250_000n });
    expect(perpsRange({ min: 12_000_000n, max: 38_250_000n })).toEqual({
      min: 12_000_000n,
      max: 38_250_000n,
    });
    expect(perpsRange({ min: 5_000_000n, max: 8_130_000n })).toBeUndefined();
    expect(() =>
      buildIncreaseRequest({ wallet: "w", market: "SOL", principal: 9_990_000n, side: "long", leverage: 2 }),
    ).toThrow(/at least \$10/);
  });

  it("Predictions offers $5 up to the most", () => {
    expect(betRange({ min: 5_000_000n, max: 8_130_000n })).toEqual({ min: 5_000_000n, max: 8_130_000n });
  });

  it("a Card that can borrow $8.13 opens on Perps saying a trade needs $10, and points to Predictions", () => {
    const words = ticket();
    expect(words).toContain("A trade needs at least $10");
    expect(words).toContain("Bet with Predictions");
    expect(words).toContain("Borrow up to $8.13");
    expect(words).not.toContain("Long");
    expect(words).not.toContain("too small to borrow");
    expect(words).not.toContain("Leverage");
  });

  it("the same Card on Predictions offers an amount from $5 once a side is picked (the amount sits under the answers)", () => {
    const html = renderToStaticMarkup(
      <TradeTicket
        reveal={small}
        limits={SPEC_LIMITS}
        busy={false}
        error={undefined}
        onBorrow={() => {}}
        onBack={() => {}}
        preview={{
          tab: "predictions",
          now: BigInt(Math.floor(Date.now() / 1000)),
          feed: "ready",
          choices: devChoices(BigInt(Math.floor(Date.now() / 1000))),
          eventId: "g1",
          outcomeKey: "g1-a:yes",
        }}
      />,
    );
    expect(html).toContain('aria-label="Amount to borrow"');
    expect(html).toMatch(/class="amount-input"[^>]*value="5"/);
    expect(text(html)).not.toContain("A trade needs at least $10");
  });
});
