import { describe, expect, it } from "vitest";
import type { LoanScreen } from "../src/lib/loanModel";
import { openLoanModel } from "../src/lib/loanModel/runner";
import { CARD, forfeitWorld, type LoanWorld, PLAYER, predictWorld, worldPorts } from "./fixtures/loan-worlds";

/** ui-baseline's clock: the fixture pages are drawn at this instant. */
const NOW = Date.parse("2026-11-27T12:00:00Z");

async function settled(world: LoanWorld | undefined): Promise<LoanScreen> {
  if (!world) throw new Error("no such fixture world");
  const { ports, clock } = worldPorts(world, NOW);
  const model = openLoanModel({ card: CARD, viewer: PLAYER }, ports);
  model.start();
  await clock.advance(0);
  model.stop();
  return model.get();
}

async function open(world: LoanWorld | undefined) {
  const screen = await settled(world);
  if (screen.kind !== "open") throw new Error(`derived ${screen.kind}, not open`);
  return screen;
}

async function closed(world: LoanWorld | undefined) {
  const screen = await settled(world);
  if (screen.kind !== "closed") throw new Error(`derived ${screen.kind}, not closed`);
  return screen;
}

describe("the Loan fixture pages are what the real model derives from their worlds", () => {
  it("Ana's practice SOL long, two hours in: open, not overdue, marked at the price read", async () => {
    const screen = await open(forfeitWorld("live", NOW));
    expect(screen.overdue).toBe(false);
    expect(screen.viewer).toBe("player");
    expect(screen.owed).toBe(30_300_000n);
    expect(screen.venue.key).toBe("practice");
    if (screen.venue.key !== "practice") return;
    expect(screen.venue.price).toBe(73_400_000n);
    expect(screen.venue.mark?.pnl).toBe(1_750_000n);
    // The entry, the 39 candles since, and the mark now.
    expect(screen.venue.points).toHaveLength(41);
    expect(screen.venue.points.at(-1)).toEqual({ time: NOW / 1000, price: 73_400_000n });
    expect(screen.exits.map((o) => [o.exit, o.open])).toEqual([
      ["repay", true],
      ["giveup", true],
    ]);
  });

  it("a short is marked as a short", async () => {
    const screen = await open(forfeitWorld("short", NOW));
    if (screen.venue.key !== "practice") throw new Error("not practice");
    expect(screen.venue.mark?.pnl).toBe(-1_750_000n);
  });

  it("six hours past the Deadline the Loan is overdue", async () => {
    expect((await open(forfeitWorld("overdue", NOW))).overdue).toBe(true);
  });

  it("on mainnet, $18.10 of USDC against $30.30 owed repays with a token held", async () => {
    const screen = await open(forfeitWorld("repay-token", NOW));
    expect(screen.repay).toEqual({ plan: "token", held: 18_100_000n });
  });

  it("an open Phoenix trade shows Phoenix's liquidation price", async () => {
    const screen = await open(forfeitWorld("phoenix-open", NOW));
    if (screen.venue.key !== "phoenix") throw new Error("not phoenix");
    expect(screen.venue.mark?.liquidationPrice).toBe(48_100_000n);
    expect(screen.repay.plan).toBe("usdc");
  });

  it("at a clock that does not move, a Phoenix look that changed the trade is repeated once, not forever", async () => {
    const world = forfeitWorld("phoenix-open", NOW);
    if (!world) throw new Error("no world");
    const { ports, clock } = worldPorts(world, NOW);
    const model = openLoanModel({ card: CARD, viewer: PLAYER }, ports);
    model.start();
    await clock.advance(0);
    model.stop();
    // The first follow saves Phoenix's figures; the second changes nothing. Each asks for the mark and the trader.
    expect(ports.calls.phoenix).toBe(4);
  });

  it("a Phoenix trade closed with $34.12 back is marked by what came back", async () => {
    const screen = await open(forfeitWorld("phoenix-back", NOW));
    if (screen.venue.key !== "phoenix") throw new Error("not phoenix");
    expect(screen.venue.mark).toEqual({ pnl: 4_120_000n, value: 34_120_000n, liquidationPrice: undefined });
    expect(screen.venue.balance).toBe(40_000_000n);
  });

  it("Ben's won bet offers Claim for what it pays", async () => {
    const screen = await open(predictWorld("won", NOW));
    expect(screen.exits).toContainEqual({ exit: "claim-winnings", open: true, amount: 64_520_000n });
  });

  it("a bet that has not won offers no Claim", async () => {
    const screen = await open(predictWorld("paid", NOW));
    expect(screen.exits.some((o) => o.exit === "claim-winnings")).toBe(false);
  });

  it("the Bot sold Carla's Card: sold at the Deadline, her share in Collect", async () => {
    const screen = await closed(forfeitWorld("sold", NOW));
    expect(screen.how.kind).toBe("sold");
    if (screen.how.kind === "sold") expect(screen.how.by).toBe("bot");
    expect(screen.claim).toBe(20_700_000n);
    expect(screen.exits).toContainEqual({ exit: "collect", open: true, amount: 20_700_000n });
  });

  it("the Bot sold a Card whose Loan carried a bet: sold, with the bet as the Position", async () => {
    const screen = await closed(forfeitWorld("sold-bet", NOW));
    expect(screen.how.kind).toBe("sold");
    expect(screen.venue.key).toBe("predict");
    expect(screen.ofThisLoan).toBe(true);
  });

  it("a repaid practice trade's Loan knows what was drawn, so the fee shows", async () => {
    const screen = await closed(forfeitWorld("repaid", NOW));
    expect(screen.how.kind).toBe("repaid");
    expect(screen.principal).toBe(30_000_000n);
  });

  it("a repaid bet's Loan does not know what was drawn", async () => {
    const screen = await closed(forfeitWorld("repaid-bet", NOW));
    expect(screen.how.kind).toBe("repaid");
    expect(screen.venue.key).toBe("predict");
    expect(screen.principal).toBeUndefined();
  });

  it("Dan's Loan was forfeited after the Grace Period", async () => {
    const screen = await closed(forfeitWorld("ours", NOW));
    expect(screen.how.kind).toBe("forfeited");
    expect(screen.claim).toBe(2_000_000n);
  });

  it("a Phoenix trade outlives the Loan the Bot sold", async () => {
    const screen = await closed(forfeitWorld("phoenix-sold", NOW));
    expect(screen.how.kind).toBe("sold");
    expect(screen.venue.key).toBe("phoenix");
  });

  it("names no world it does not have", () => {
    expect(forfeitWorld("nope", NOW)).toBeUndefined();
    expect(predictWorld("nope", NOW)).toBeUndefined();
  });
});
