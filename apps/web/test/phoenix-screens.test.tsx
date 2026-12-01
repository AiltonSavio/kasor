// Ticket 68: a real Phoenix trade is never called practice, and its liquidation price is Phoenix's own. Ana's Loan 3 opened
// SOL Up at 3x on Phoenix at $71.40; Phoenix liquidates it at $47.60.
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { PhoenixTradePanel } from "../src/components/PhoenixTradePanel";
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

  it("ticket 69: on the third empty read, a liquidation in Phoenix's history closes the trade as liquidated, at its price", () => {
    const fill = { signature: "liquidation", price: 47_550_000n, liquidated: true, at: 1_900 };
    expect(followPhoenixTrade(onPhoenix, state(undefined), 47_000_000n, 2_000, 2, fill).trade).toMatchObject({
      status: "closed",
      exitPrice: 47_550_000n,
      phoenix: { liquidated: true },
    });
  });

  it("ticket 69: a close made on Phoenix itself takes the fill's price, not the price when the Card noticed", () => {
    const fill = { signature: "their-close", price: 73_100_000n, liquidated: false, at: 1_900 };
    const { trade } = followPhoenixTrade(onPhoenix, state(undefined), 74_000_000n, 2_000, 2, fill);
    expect(trade).toMatchObject({ status: "closed", exitPrice: 73_100_000n });
    expect(trade.phoenix?.liquidated).toBeUndefined();
  });

  it("ticket 69: a fill older than the trade's own fill is another, earlier position's and is ignored", () => {
    const fill = { signature: "old", price: 60_000_000n, liquidated: true, at: 500 };
    expect(followPhoenixTrade(onPhoenix, state(undefined), 70_000_000n, 2_000, 2, fill).trade).toMatchObject({
      status: "closed",
      exitPrice: 70_000_000n,
    });
  });

  it("ticket 69: a trade that ends on Phoenix notes how much of it is still there, to move to the wallet", () => {
    const ended = state(undefined);
    Object.assign(ended.snapshot.subaccounts[0] ?? {}, {
      collateral: "33900000",
      margin: {
        positions: {},
        withdrawableQuoteCollateral: { value: 33_900_000, decimals: 6, ui: "33.900000" },
      },
    });
    const { trade } = followPhoenixTrade(
      {
        ...onPhoenix,
        phoenix: { ...onPhoenix.phoenix, owner: onPhoenix.phoenix?.owner ?? "", collateralBefore: "0" },
      },
      ended,
      74_000_000n,
      2_000,
      2,
    );
    expect(trade).toMatchObject({ status: "closed", phoenix: { left: "33900000" } });
    expect(
      followPhoenixTrade(onPhoenix, state(undefined), 74_000_000n, 2_000, 2).trade.phoenix?.left,
    ).toBeUndefined();
  });

  it("ticket 69: an open position stays followed whatever happened to the Loan", () => {
    // At the Deadline the Card is sold back; the trade is Phoenix's and the Player's, and the Card keeps following it.
    expect(followPhoenixTrade(onPhoenix, state("126"), 75_000_000n, 9_000, 0).trade.status).toBe("open");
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

describe("ticket 69: the Phoenix trade on the Loan", () => {
  const panel = (trade: SimulatedTrade, canAct = true) =>
    text(
      renderToStaticMarkup(
        <PhoenixTradePanel
          trade={trade}
          owed={30_300_000n}
          canAct={canAct}
          busy={false}
          onClose={() => {}}
        />,
      ),
    );
  const ended = (
    phoenix: Partial<NonNullable<SimulatedTrade["phoenix"]>>,
    exitPrice: bigint,
  ): SimulatedTrade => ({
    ...onPhoenix,
    status: "closed",
    exitPrice,
    phoenix: { owner: onPhoenix.phoenix?.owner ?? "", ...phoenix },
  });

  it("an open trade offers Close trade and says it outlives the Card's sale", () => {
    const shown = panel(onPhoenix);
    expect(shown).toContain("Close trade");
    expect(shown).toContain("your trade stays open on Phoenix and stays yours");
  });

  it("only the wallet holding the trade gets the button", () => {
    expect(panel(onPhoenix, false)).not.toContain("Close trade");
  });

  it("a liquidated trade says so in one sentence and offers no Close trade", () => {
    const shown = panel(ended({ liquidated: true, returned: "0" }, 47_550_000n));
    expect(shown.trim()).toBe("Phoenix liquidated your trade when SOL reached $47.55: the position is gone.");
  });

  it("a closed trade with USDC still on Phoenix offers to move it, not to close again", () => {
    const shown = panel(ended({ left: "34120000" }, 72_970_000n));
    expect(shown).toContain("Move $34.12 to your wallet");
    expect(shown).not.toContain("Close trade");
  });

  it("a practice trade shows nothing: devnet is unchanged", () => {
    expect(panel(base)).toBe("");
  });
});
