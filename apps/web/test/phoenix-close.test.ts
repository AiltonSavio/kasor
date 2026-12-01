// Ticket 69: closing a real Phoenix trade and taking its USDC back to repay. Ana drew $30 and went SOL Up at 3x. Each
// answer below was recorded from Phoenix's mainnet API on 2026-12-01; nothing reaches the network.
import {
  flight,
  getEmberWithdrawDecoder,
  getPlaceMarketOrderDecoder,
  getWithdrawFundsDecoder,
  OrderFlags,
  Side,
} from "@ellipsis-labs/rise";
import { AccountRole, address, type Instruction } from "@solana/kit";
import { findAssociatedTokenPda, TOKEN_PROGRAM_ADDRESS } from "@solana-program/token";
import { describe, expect, it } from "vitest";
import { ConfirmationUnknown } from "../src/lib/chain";
import { parsePhoenixExchange, phoenixLastFill, phoenixShare } from "../src/lib/phoenix";
import { phoenixCloseInstructions, phoenixWithdrawInstructions } from "../src/lib/phoenixClose";
import { closePhoenixTrade, type PhoenixCloseDeps } from "../src/lib/phoenixTrade";
import type { SimulatedTrade } from "../src/lib/trade";
import exchangeAnswer from "./fixtures/phoenix-exchange.json";
import collateralOnly from "./fixtures/phoenix-trader-state-collateral-only.json";
import fresh from "./fixtures/phoenix-trader-state-fresh.json";
import trading from "./fixtures/phoenix-trader-state-sol-short.json";
import closedHistory from "./fixtures/phoenix-trades-sol-closed.json";
import liquidatedHistory from "./fixtures/phoenix-trades-sol-liquidated.json";
import unknownUser from "./fixtures/phoenix-trades-unknown-user.json";

describe("phoenixShare: what of the Phoenix account is the Loan's trade", () => {
  it("is everything Phoenix lets the wallet withdraw when the account held nothing before the open", () => {
    // The recorded account holds $0.803202 and no position; all of it may be withdrawn.
    expect(phoenixShare(collateralOnly, 0n)).toBe(803_202n);
  });

  it("leaves what the wallet already held on Phoenix before the open where it is", () => {
    expect(phoenixShare(collateralOnly, 500_000n)).toBe(303_202n);
  });

  it("never asks for more than Phoenix lets the wallet withdraw", () => {
    // $77.41 of collateral, but open positions hold margin: Phoenix lets $57.86 out.
    expect(phoenixShare(trading, 0n)).toBe(57_860_881n);
  });

  it("is nothing when the account holds less than before the open, or Phoenix has no account for the wallet", () => {
    expect(phoenixShare(collateralOnly, 900_000n)).toBe(0n);
    expect(phoenixShare(fresh, 0n)).toBe(0n);
  });
});

describe("phoenixLastFill: how a position ended, from Phoenix's fill history", () => {
  it("reads the fill that took the main account's position to zero: price and that it was the Player's own order", () => {
    // BdHBx… closed 0.03 SOL short at $72.97 with a market order.
    expect(phoenixLastFill(closedHistory, "SOL")).toEqual({
      signature: "3mnvKaVcvcbG7kgASdK9zwSL2sjGWPibTir7YUL4AvgbfoCQsaBjdXXgA1FqZV99h9yYdAJ2ibUPCWSn2cReFqjA",
      price: 72_970_000n,
      liquidated: false,
      at: Date.parse("2026-12-01T14:01:01Z"),
    });
  });

  it("says when Phoenix liquidated the position", () => {
    const answer = structuredClone(liquidatedHistory);
    // The recorded liquidation was in sub-account 1; Kasor trades live in the main account.
    for (const fill of answer.data) fill.subaccountIndex = 0;
    expect(phoenixLastFill(answer, "SOL")).toMatchObject({ liquidated: true, price: 71_600_000n });
  });

  it("ignores other sub-accounts, other markets and fills that left a position open", () => {
    expect(phoenixLastFill(liquidatedHistory, "SOL")).toBeUndefined();
    expect(phoenixLastFill(closedHistory, "BTC")).toBeUndefined();
  });

  it("knows nothing for a wallet Phoenix's history has never seen", () => {
    // Phoenix answers 404 with this body; fetchPhoenixFills reads the 404 as no fills, and a body like it reads the same.
    expect(phoenixLastFill(unknownUser, "SOL")).toBeUndefined();
  });
});

describe("phoenixCloseInstructions: the Player's close, one order", () => {
  const exchange = parsePhoenixExchange(exchangeAnswer);
  const ana = address("9JiF5DRCnwZRXQ5db3SYwwo4Aw6SMxRvWvWmqJ8wu32D");
  // Ana holds 126 lots of SOL long (0.01 SOL each); SOL is at $73.50 when she taps Close trade.
  const anaLong = {
    wallet: ana,
    market: "SOL" as const,
    side: "long" as const,
    lots: 126n,
    price: 73_500_000n,
  };
  const packetOf = (instructions: Instruction[]) => {
    expect(instructions).toHaveLength(2);
    const [, proxy] = instructions;
    return { proxy, packet: getPlaceMarketOrderDecoder().decode(proxy?.data?.slice(8) ?? new Uint8Array()) };
  };

  it("sells all 126 lots of a long, reduce-only and all or nothing, at most 2% below the price", async () => {
    const { packet } = packetOf(await phoenixCloseInstructions(exchange, anaLong));
    expect(packet.side).toBe(Side.Ask);
    expect(packet.numBaseLots).toBe(126n);
    expect(packet.minBaseLotsToFill).toBe(126n);
    expect(packet.orderFlags).toBe(OrderFlags.ReduceOnly);
    // $73.50 - 2% = $72.03, a SOL tick being $0.01.
    expect(packet.priceInTicks).toBe(7203n);
  });

  it("buys back a short, at most 2% above the price", async () => {
    const { packet } = packetOf(await phoenixCloseInstructions(exchange, { ...anaLong, side: "short" }));
    expect(packet.side).toBe(Side.Bid);
    expect(packet.orderFlags).toBe(OrderFlags.ReduceOnly);
    // $73.50 + 2% = $74.97.
    expect(packet.priceInTicks).toBe(7497n);
  });

  it("asks for Solana's most compute: a wallet with many Phoenix positions needs over a million units to close", async () => {
    // Simulated on mainnet 2026-12-01: closing 1 lot of SOL in an account with about 90 positions took 1,260,246 units.
    const [limit] = await phoenixCloseInstructions(exchange, anaLong);
    expect(limit?.programAddress).toBe("ComputeBudget111111111111111111111111111111");
    expect([...(limit?.data ?? [])]).toEqual([2, 0xc0, 0x5c, 0x15, 0x00]);
  });

  it("goes through Flight with our builder, like the open", async () => {
    const { proxy } = packetOf(await phoenixCloseInstructions(exchange, anaLong));
    expect(proxy?.programAddress).toBe(flight.FLIGHT_PROGRAM_ADDRESS);
    expect(proxy?.accounts?.[2]?.address).toBe("FQJZuGgzKtUxRsKJns9KcPy4nGvkAJwL6XF5P6TDhgTc");
    expect(proxy?.accounts?.[3]?.address).toBe("K81hwLWoNv9vJNTeDFWeexwnhgMiQhQaohWeN6Xk4KT");
  });
});

describe("phoenixWithdrawInstructions: the USDC back to the Player's wallet", () => {
  const exchange = parsePhoenixExchange(exchangeAnswer);
  const ana = address("9JiF5DRCnwZRXQ5db3SYwwo4Aw6SMxRvWvWmqJ8wu32D");

  it("takes exactly the amount out of Phoenix and through Ember into Ana's own USDC account", async () => {
    const instructions = await phoenixWithdrawInstructions(exchange, { wallet: ana, amount: 34_120_000n });
    const withdraw = instructions.find(
      (ix) => ix.programAddress === "EtrnLzgbS7nMMy5fbD42kXiUzGg8XQzJ972Xtk1cjWih",
    );
    const ember = instructions.find(
      (ix) => ix.programAddress === "EMBERpYNE6ehWmXymZZS2skiFmCa9V5dp14e1iduM5qy",
    );
    expect(getWithdrawFundsDecoder().decode(withdraw?.data ?? new Uint8Array())).toBe(34_120_000n);
    expect(getEmberWithdrawDecoder().decode(Uint8Array.from(ember?.data ?? []))).toBe(34_120_000n);
    const [usdc] = await findAssociatedTokenPda({
      owner: ana,
      mint: address("EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v"),
      tokenProgram: TOKEN_PROGRAM_ADDRESS,
    });
    expect(ember?.accounts?.map((a) => a.address)).toContain(usdc);
  });

  it("asks for Solana's most compute too: a withdraw from a busy account took 384,950 units", async () => {
    const [limit] = await phoenixWithdrawInstructions(exchange, { wallet: ana, amount: 34_120_000n });
    expect(limit?.programAddress).toBe("ComputeBudget111111111111111111111111111111");
  });

  it("is signed by Ana alone", async () => {
    const instructions = await phoenixWithdrawInstructions(exchange, { wallet: ana, amount: 34_120_000n });
    const signers = new Set(
      instructions.flatMap((ix) =>
        (ix.accounts ?? []).filter((a) => a.role >= AccountRole.READONLY_SIGNER).map((a) => a.address),
      ),
    );
    expect([...signers]).toEqual([ana]);
  });
});

describe("closePhoenixTrade: Close trade on the Loan, then the USDC back to the wallet", () => {
  const ana = "9JiF5DRCnwZRXQ5db3SYwwo4Aw6SMxRvWvWmqJ8wu32D";
  // Ana's $30 SOL Up at 3x, filled at $71.40 for 126 lots.
  const open: SimulatedTrade = {
    simulated: false,
    phoenix: {
      owner: ana,
      signature: "open-signature",
      lots: "126",
      liquidation: "47600000",
      collateralBefore: "0",
    },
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
  /** Ana's account holding her 126 lots long, from the recorded account. */
  const holding = (() => {
    const answer = structuredClone(trading);
    const main = answer.snapshot.subaccounts[0];
    if (!main) throw new Error("fixture has no main account");
    main.positions = main.positions
      .filter((p) => p.symbol === "SOL")
      .map((p) => ({ ...p, basePositionLots: "126", entryPriceUsd: "71.4" }));
    return answer;
  })();
  /** Her account once the close filled: SOL rose, $34.12 is left and may all be withdrawn. */
  const afterClose = (collateral = 34_120_000) => {
    const answer = structuredClone(collateralOnly);
    const main = answer.snapshot.subaccounts[0];
    if (!main) throw new Error("fixture has no main account");
    main.collateral = String(collateral);
    main.margin.withdrawableQuoteCollateral.value = collateral;
    return answer;
  };
  /** Phoenix's history once her close filled at $72.97 (the recorded close, made hers). */
  const closedFills = (() => {
    const answer = structuredClone(closedHistory);
    const [last] = answer.data;
    if (last) last.signature = "close-signature";
    return answer;
  })();
  const liquidatedFills = (() => {
    const answer = structuredClone(liquidatedHistory);
    for (const fill of answer.data) fill.subaccountIndex = 0;
    return answer;
  })();

  function deps(over: Partial<PhoenixCloseDeps> & { states: unknown[]; sends?: (string | Error)[] }) {
    const signed: Instruction[][] = [];
    const saved: SimulatedTrade[] = [];
    const steps: number[] = [];
    const amounts: string[] = [];
    const states = [...over.states];
    const sends = [...(over.sends ?? ["close-signature", "withdraw-signature"])];
    const { states: _, sends: __, ...rest } = over;
    const d: PhoenixCloseDeps = {
      traderState: async () => (states.length > 1 ? states.shift() : states[0]),
      exchange: async () => exchangeAnswer,
      markPrice: async () => 73_500_000n,
      fills: async () => closedFills,
      sign: async (instructions) => {
        signed.push(instructions);
        return new Uint8Array([signed.length]);
      },
      send: async () => {
        const next = sends.shift();
        if (next instanceof Error) throw next;
        return next ?? "extra-signature";
      },
      received: async (signature) => (signature === "withdraw-signature" ? 34_120_000n : undefined),
      save: (trade) => saved.push(trade),
      wait: async () => {},
      now: () => 1_000_000,
      step: (i) => steps.push(i),
      amount: (text) => amounts.push(text),
      ...rest,
    };
    return { deps: d, signed, saved, steps, amounts };
  }

  it("close and fill: Ana signs the close, then the withdraw, and $34.12 is back in her wallet", async () => {
    const t = deps({ states: [holding, afterClose()] });
    const outcome = await closePhoenixTrade(open, t.deps);
    expect(t.signed).toHaveLength(2);
    // The close is one reduce-only order selling her 126 lots.
    const packet = getPlaceMarketOrderDecoder().decode(t.signed[0]?.[1]?.data?.slice(8) ?? new Uint8Array());
    expect(packet).toMatchObject({ side: Side.Ask, numBaseLots: 126n, orderFlags: OrderFlags.ReduceOnly });
    const withdraw = t.signed[1]?.find(
      (ix) => ix.programAddress === "EtrnLzgbS7nMMy5fbD42kXiUzGg8XQzJ972Xtk1cjWih",
    );
    expect(getWithdrawFundsDecoder().decode(withdraw?.data ?? new Uint8Array())).toBe(34_120_000n);
    expect(outcome).toEqual({ ok: true, returned: 34_120_000n });
    expect(t.steps).toEqual([1]);
    expect(t.amounts).toEqual(["$34.12"]);
    // The trade reads closed at Phoenix's fill price as soon as the close lands, then with what came back.
    expect(t.saved.at(-1)).toMatchObject({
      status: "closed",
      exitPrice: 72_970_000n,
      phoenix: { close: "close-signature", returned: "34120000", withdraw: "withdraw-signature" },
    });
  });

  it("a close Phoenix refuses leaves the position open, withdraws nothing and says so", async () => {
    const t = deps({ states: [holding], sends: [new Error("Transaction simulation failed")] });
    const outcome = await closePhoenixTrade(open, t.deps);
    expect(t.signed).toHaveLength(1);
    expect(t.saved).toEqual([]);
    expect(outcome).toEqual({
      ok: false,
      maybe: false,
      message: "The trade was not closed on Phoenix. It is still open. Try again.",
    });
  });

  it("a close whose answer was lost is never called not made", async () => {
    const t = deps({ states: [holding], sends: [new ConfirmationUnknown("lost")] });
    const outcome = await closePhoenixTrade(open, t.deps);
    expect(outcome).toEqual({
      ok: false,
      maybe: true,
      message:
        "We could not confirm the close on Phoenix: it may have gone through. The Card checks Phoenix again.",
    });
    expect(t.signed).toHaveLength(1);
  });

  it("a withdraw that fails leaves the trade closed with $34.12 on Phoenix; the next tap only withdraws", async () => {
    const first = deps({
      states: [holding, afterClose()],
      sends: ["close-signature", new Error("blockhash expired")],
    });
    const outcome = await closePhoenixTrade(open, first.deps);
    expect(outcome).toEqual({
      ok: false,
      maybe: false,
      message: "Your trade is closed. $34.12 is still on Phoenix: try again to move it to your wallet.",
    });
    const closed = first.saved.at(-1);
    expect(closed).toMatchObject({
      status: "closed",
      phoenix: { close: "close-signature", left: "34120000" },
    });
    if (!closed) throw new Error("not saved");

    const again = deps({ states: [afterClose()], sends: ["withdraw-signature"] });
    expect(await closePhoenixTrade(closed, again.deps)).toEqual({ ok: true, returned: 34_120_000n });
    expect(again.signed).toHaveLength(1);
    expect(again.steps).toEqual([1]);
  });

  it("leaves money the wallet already had on Phoenix before the open where it is", async () => {
    const t = deps({
      states: [holding, afterClose(44_120_000)],
      received: async () => 34_120_000n,
    });
    await closePhoenixTrade(
      { ...open, phoenix: { owner: ana, lots: "126", collateralBefore: "10000000" } },
      t.deps,
    );
    const withdraw = t.signed[1]?.find(
      (ix) => ix.programAddress === "EtrnLzgbS7nMMy5fbD42kXiUzGg8XQzJ972Xtk1cjWih",
    );
    expect(getWithdrawFundsDecoder().decode(withdraw?.data ?? new Uint8Array())).toBe(34_120_000n);
  });

  it("waits for Phoenix to show the close before it works out the withdraw", async () => {
    const t = deps({ states: [holding, holding, afterClose()] });
    expect(await closePhoenixTrade(open, t.deps)).toEqual({ ok: true, returned: 34_120_000n });
  });

  it("review fix: one empty read of a lagging Phoenix node at the tap does not end a trade that is still open", async () => {
    // The first read misses the position; the next ones show it, so the close goes ahead.
    const t = deps({ states: [afterClose(0), holding, holding, afterClose()] });
    expect(await closePhoenixTrade(open, t.deps)).toEqual({ ok: true, returned: 34_120_000n });
    expect(t.signed).toHaveLength(2);
  });

  it("review fix: a confirmed close Phoenix does not show yet ticks the close and leaves the USDC to move on Try again", async () => {
    const t = deps({ states: [holding] });
    const outcome = await closePhoenixTrade(open, t.deps);
    expect(t.steps).toEqual([1]);
    expect(outcome).toEqual({
      ok: false,
      maybe: false,
      message:
        "Your trade is closed. Phoenix does not show it yet: try again in a moment to move its USDC to your wallet.",
    });
    expect(t.saved.at(-1)).toMatchObject({ status: "closed", phoenix: { close: "close-signature" } });
  });

  it("review fix: after a move that may have landed, a tap within a minute and a half sends nothing", async () => {
    const first = deps({
      states: [holding, afterClose()],
      sends: ["close-signature", new ConfirmationUnknown("lost")],
    });
    expect(await closePhoenixTrade(open, first.deps)).toEqual({
      ok: false,
      maybe: true,
      message:
        "Your trade is closed. We could not confirm the move of $34.12 to your wallet: it may have gone through. Check your wallet before moving it again.",
    });
    const unsure = first.saved.at(-1);
    expect(unsure).toMatchObject({ phoenix: { sent: { amount: "34120000", at: 1_000_000 } } });
    expect(unsure?.phoenix?.left).toBeUndefined();
    if (!unsure) throw new Error("not saved");

    const soon = deps({ states: [afterClose()], now: () => 1_060_000 });
    expect(await closePhoenixTrade(unsure, soon.deps)).toEqual({
      ok: false,
      maybe: true,
      message: "Your last move may still reach your wallet. Wait a minute, then try again.",
    });
    expect(soon.signed).toHaveLength(0);
  });

  it("review fix: once Phoenix shows nothing left after a move that may have landed, that move is what came back", async () => {
    const unsure: SimulatedTrade = {
      ...open,
      status: "closed",
      exitPrice: 72_970_000n,
      phoenix: {
        owner: ana,
        collateralBefore: "0",
        close: "close-signature",
        sent: { amount: "34120000", at: 1_000_000 },
      },
    };
    const later = deps({ states: [afterClose(0)], now: () => 1_200_000 });
    expect(await closePhoenixTrade(unsure, later.deps)).toEqual({ ok: true, returned: 34_120_000n });
    expect(later.signed).toHaveLength(0);
    expect(later.saved.at(-1)?.phoenix).toMatchObject({ returned: "34120000" });
    expect(later.saved.at(-1)?.phoenix?.sent).toBeUndefined();
  });

  it("a position Phoenix liquidated before the tap places no order: the trade reads liquidated, nothing to withdraw", async () => {
    const t = deps({ states: [afterClose(0)], fills: async () => liquidatedFills });
    const outcome = await closePhoenixTrade(open, t.deps);
    expect(t.signed).toHaveLength(0);
    expect(outcome).toEqual({ ok: true, returned: 0n });
    expect(t.saved.at(-1)).toMatchObject({
      status: "closed",
      exitPrice: 71_600_000n,
      phoenix: { liquidated: true },
    });
  });
});
