// @vitest-environment happy-dom
// Ticket 68: after the Draw, the perp trade is practice on devnet and a real Phoenix order on mainnet. Ana borrowed $30
// against her Card (Loan 3) and picked SOL Up at 3x.
import { address } from "@solana/kit";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { PhoenixTradeOutcome } from "../src/lib/phoenixTrade";

const ana = address("9JiF5DRCnwZRXQ5db3SYwwo4Aw6SMxRvWvWmqJ8wu32D");
const card = address("BYbbpywfd3AuB98Djq1zqz2rbCHYiLKM6hG84pNoCe1z");
const choice = { principal: 30_000_000n, market: "SOL" as const, side: "long" as const, leverage: 3 };
const ref = { card, loanNumber: 3n };

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
  localStorage.clear();
});

async function onNetwork(network: "devnet" | "mainnet") {
  vi.resetModules();
  vi.stubEnv("NEXT_PUBLIC_NETWORK", network);
  // a mainnet build is always given its RPC (src/lib/rpcSetting.ts)
  vi.stubEnv("NEXT_PUBLIC_RPC_URL", "https://rpc.example");
  return import("../src/lib/perpOpen");
}

describe("openPerpTrade", () => {
  it("on mainnet places the order on Phoenix and remembers a real trade at Phoenix's entry", async () => {
    const { openPerpTrade } = await onNetwork("mainnet");
    const placed: PhoenixTradeOutcome = {
      ok: true,
      signature: "open-signature",
      onboarded: true,
      position: { side: "long", lots: 126n, size: 8_996_400n, entry: 71_400_000n, liquidation: 47_600_000n },
      collateralBefore: 0n,
    };
    const place = vi.fn(async () => placed);
    const outcome = await openPerpTrade({ wallet: ana, ref, choice, now: 1_000, place, price: vi.fn() });
    expect(place).toHaveBeenCalledWith({ wallet: ana, ...choice });
    expect(outcome).toMatchObject({
      ok: true,
      trade: {
        simulated: false,
        status: "open",
        entryPrice: 71_400_000n,
        collateral: 30_000_000n,
        phoenix: {
          owner: ana,
          signature: "open-signature",
          lots: "126",
          liquidation: "47600000",
          collateralBefore: "0",
        },
      },
    });
    const { loadTrade } = await import("../src/lib/trade");
    expect(loadTrade(ref)).toMatchObject({ simulated: false, entryPrice: 71_400_000n });
  });

  it("on mainnet keeps the Loan open with the USDC in the wallet when Phoenix does not take the order", async () => {
    const { openPerpTrade } = await onNetwork("mainnet");
    const message =
      "Your Loan is open and the $30 is in your wallet. The trade was not made on Phoenix. Try again, or repay the Loan to take your Card back.";
    const outcome = await openPerpTrade({
      wallet: ana,
      ref,
      choice,
      now: 1_000,
      place: async () => ({ ok: false, maybe: false, message }),
      price: vi.fn(),
    });
    expect(outcome).toEqual({ ok: true, betFailed: message, retryTrade: { loanNumber: 3n, choice } });
    const { loadTrade } = await import("../src/lib/trade");
    expect(loadTrade(ref)).toBeUndefined();
  });

  it("on mainnet offers no retry when the order may have gone through, so a second position cannot be opened by mistake", async () => {
    const { openPerpTrade } = await onNetwork("mainnet");
    const message =
      "Your Loan is open. We could not confirm the trade on Phoenix: it may have gone through. Check your position on the Card.";
    const outcome = await openPerpTrade({
      wallet: ana,
      ref,
      choice,
      now: 1_000,
      place: async () => ({
        ok: false,
        maybe: true,
        signature: "open-signature",
        collateralBefore: 5_000_000n,
        message,
      }),
      price: vi.fn(),
    });
    expect(outcome).toEqual({ ok: true, betFailed: message });
    // The Card has the order to follow: Phoenix's account is read until the position shows.
    const { loadTrade } = await import("../src/lib/trade");
    expect(loadTrade(ref)).toMatchObject({
      simulated: false,
      status: "requested",
      phoenix: { owner: ana, signature: "open-signature", collateralBefore: "5000000" },
    });
  });

  it("on devnet stays a practice trade at the market price and never reaches Phoenix", async () => {
    const { openPerpTrade } = await onNetwork("devnet");
    const place = vi.fn();
    const outcome = await openPerpTrade({
      wallet: ana,
      ref,
      choice,
      now: 1_000,
      place,
      price: async () => 71_010_000n,
    });
    expect(place).not.toHaveBeenCalled();
    expect(outcome).toMatchObject({
      ok: true,
      trade: { simulated: true, status: "open", entryPrice: 71_010_000n },
    });
  });
});
