// Ticket 68: a real Phoenix trade is never called practice, and its liquidation price is Phoenix's own. Ana's Loan 3 opened
// SOL Up at 3x on Phoenix at $71.40; Phoenix liquidates it at $47.60.
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { receiptTail } from "../src/components/Receipt";
import { perpResultLines } from "../src/lib/perpWords";
import { followPhoenixTrade } from "../src/lib/phoenixFollow";
import type { SimulatedTrade } from "../src/lib/trade";

const base: SimulatedTrade = {
  simulated: true,
  card: "BYbbpywfd3AuB98Djq1zqz2rbCHYiLKM6hG84pNoCe1z",
  loanNumber: 3n,
  market: "SOL",
  side: "long",
  leverage: 3,
  collateral: 30_000_000n,
  status: "open",
  requestedAt: 1_000,
  filledAt: 1_000,
  entryPrice: 71_400_000n,
};
const onPhoenix: SimulatedTrade = {
  ...base,
  simulated: false,
  phoenix: {
    owner: "9JiF5DRCnwZRXQ5db3SYwwo4Aw6SMxRvWvWmqJ8wu32D",
    signature: "open-signature",
    lots: "126",
    liquidation: "47600000",
  },
};
const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");

describe("perpResultLines: under the result on the wait's last screen", () => {
  it("a Phoenix trade shows its entry and Phoenix's liquidation price, with no practice line", () => {
    expect(perpResultLines(onPhoenix)).toEqual(["Entry $71.40", "Liquidation $47.60"]);
  });

  it("a Phoenix trade with no liquidation price of its own shows only the entry", () => {
    expect(perpResultLines({ ...onPhoenix, phoenix: { owner: "o", signature: "s", lots: "126" } })).toEqual([
      "Entry $71.40",
    ]);
  });

  it("a practice trade keeps its estimate and says it is practice", () => {
    expect(perpResultLines(base)).toEqual([
      "Entry $71.40",
      "Liquidation $47.60",
      "Practice: no order was placed",
    ]);
  });
});

describe("the receipt's trade section", () => {
  it("does not tag a Phoenix trade as practice", () => {
    const tail = receiptTail({ trade: onPhoenix });
    expect(tail?.note).toBeUndefined();
    expect(text(renderToStaticMarkup(<div>{tail?.section}</div>))).not.toContain("PRACTICE");
  });

  it("still tags a practice trade", () => {
    const tail = receiptTail({ trade: base });
    expect(tail?.note).toBeDefined();
    expect(text(renderToStaticMarkup(<div>{tail?.section}</div>))).toContain("PRACTICE");
  });
});

describe("followPhoenixTrade: the live Card follows the position on Phoenix", () => {
  const state = (lots: string | undefined, liquidation = { value: 476_000, decimals: 4, ui: "47.6000" }) => ({
    snapshot: {
      capabilities: { flags: 62, state: "cold" },
      subaccounts: [
        {
          subaccountIndex: 0,
          positions:
            lots === undefined
              ? []
              : [
                  {
                    symbol: "SOL",
                    basePositionLots: lots,
                    entryPriceUsd: "71.4",
                    virtualQuotePositionLots: "-8996400",
                  },
                ],
          margin: { positions: { SOL: { liquidationPrice: liquidation } } },
        },
      ],
    },
  });

  it("takes Phoenix's latest liquidation price while the position is open", () => {
    const { trade, emptyReads } = followPhoenixTrade(
      onPhoenix,
      state("126", { value: 480_000, decimals: 4, ui: "48.0000" }),
      70_000_000n,
      2_000,
      2,
    );
    expect(trade).toMatchObject({ status: "open", phoenix: { liquidation: "48000000" } });
    expect(emptyReads).toBe(0);
  });

  it("does not close the trade on one or two empty reads, which a lagging Phoenix node can answer", () => {
    const once = followPhoenixTrade(onPhoenix, state(undefined), 70_000_000n, 2_000, 0);
    expect(once).toEqual({ trade: onPhoenix, emptyReads: 1 });
    const twice = followPhoenixTrade(onPhoenix, state(undefined), 70_000_000n, 2_000, 1);
    expect(twice).toEqual({ trade: onPhoenix, emptyReads: 2 });
  });

  it("shows the trade closed, at the price then, on the third empty read in a row", () => {
    expect(followPhoenixTrade(onPhoenix, state(undefined), 70_000_000n, 2_000, 2).trade).toMatchObject({
      status: "closed",
      exitPrice: 70_000_000n,
      closedAt: 2_000,
    });
  });

  it("fills an order that may have gone through once Phoenix shows its position", () => {
    const sent: SimulatedTrade = {
      ...onPhoenix,
      status: "requested",
      entryPrice: undefined,
      filledAt: undefined,
      phoenix: { owner: "9JiF5DRCnwZRXQ5db3SYwwo4Aw6SMxRvWvWmqJ8wu32D" },
    };
    expect(followPhoenixTrade(sent, state("126"), 70_000_000n, 2_000, 0).trade).toMatchObject({
      status: "open",
      entryPrice: 71_400_000n,
      filledAt: 2_000,
      phoenix: { lots: "126", liquidation: "47600000" },
    });
  });

  it("leaves a practice trade alone", () => {
    expect(followPhoenixTrade(base, state(undefined), 70_000_000n, 2_000, 2)).toEqual({
      trade: base,
      emptyReads: 0,
    });
  });
});
