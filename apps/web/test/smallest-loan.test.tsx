import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { TradeTicket } from "../src/components/TradeTicket";
import { drawLimit, SPEC_LIMITS } from "../src/lib/borrow";
import type { Reveal } from "../src/lib/flow";
import { devChoices } from "../src/lib/predict/devData";
import { betRange } from "../src/lib/predict/view";
import { withData } from "./helpers/dataRoot";

const prices = vi.hoisted(() => ({ BTC: 50_577_000_000n }));
vi.mock("../src/lib/useMarketPrices", () => ({ useMarketPrices: () => ({ prices, stats: {} }) }));

const text = (html: string) =>
  html
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();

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
const ticket = (cannotBorrow?: string, reveal = small, btc = 50_577_000_000n) => {
  prices.BTC = btc;
  return text(
    renderToStaticMarkup(
      withData(
        <TradeTicket
          reveal={reveal}
          cannotBorrow={cannotBorrow}
          limits={SPEC_LIMITS}
          busy={false}
          error={undefined}
          selection={{ tab: "perps", market: "BTC", side: "long" }}
          onBorrow={() => {}}
          onBack={() => {}}
        />,
      ),
    ),
  );
};

describe("the smallest Loan is $5; a perp trade needs one lot of its market", () => {
  it("shows the allowance refusal without quoting a Draw or a trade funded by it", () => {
    const refusal =
      "Collector Crypt cannot buy this Card back through our route right now, so we cannot lend against it. Keep and Sell still work.";
    const words = ticket(refusal, { ...small, buyback: 51_000_000n });
    expect(words).toContain(refusal);
    expect(words).not.toMatch(/Borrow up to|Amount to borrow|you borrow stays in your wallet/i);
  });

  it("the spec's smallest Draw is $5", () => {
    expect(SPEC_LIMITS.minDraw).toBe(5_000_000n);
    expect(drawLimit(small.buyback, SPEC_LIMITS).range).toEqual({ min: 5_000_000n, max: 9_750_000n });
  });

  it("Predictions offers $5 up to the most", () => {
    expect(betRange({ min: 5_000_000n, max: 9_750_000n })).toEqual({ min: 5_000_000n, max: 9_750_000n });
  });

  it("a Card that can borrow $9.75 trades BTC at today's price, from the smallest Loan", () => {
    const words = ticket();
    expect(words).toContain("Borrow up to $9.75");
    expect(words).toContain("Long");
    expect(words).toContain("Min $5");
    expect(words).not.toMatch(/trade (at \dx )?needs/);
  });

  it("the same Card, when one BTC lot costs $30, is told what a trade needs and keeps the leverage choice", () => {
    const words = ticket(undefined, small, 300_000_000_000n);
    expect(words).toContain("This Card can borrow up to $9.75. A BTC trade at 3x needs $10.50");
    expect(words).toContain(
      "The smallest BTC trade is 0.0001 BTC. More leverage needs less, and another market may.",
    );
    expect(words).toContain("2x 3x 5x 10x");
    expect(words).toContain("Bet with Predictions");
    expect(words).not.toContain("Long");
    expect(words).not.toContain("too small to borrow");
    expect(words).not.toMatch(/Jupiter/);
  });

  it("the same Card on Predictions offers an amount from $5 once a side is picked (the amount sits under the answers)", () => {
    const html = renderToStaticMarkup(
      withData(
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
      ),
    );
    expect(html).toContain('aria-label="Amount to borrow"');
    expect(html).toMatch(/class="amount-input"[^>]*value="5"/);
    expect(text(html)).not.toMatch(/trade (at \dx )?needs/);
  });
});
