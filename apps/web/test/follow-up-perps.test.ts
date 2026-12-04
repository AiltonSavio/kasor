import { describe, expect, it, vi } from "vitest";
import { perps } from "../src/lib/followUps/perps";
import type { Network } from "../src/lib/followUps/port";
import type { ChoiceOf } from "../src/lib/ticketChoice";
import fresh from "./fixtures/phoenix-trader-state-fresh.json";
import trading from "./fixtures/phoenix-trader-state-sol-short.json";

const PLAYER = "11111111111111111111111111111111";
const sol: ChoiceOf<"perps"> = {
  kind: "perps",
  principal: 30_000_000n,
  market: "SOL",
  side: "long",
  leverage: 3,
  minDeadline: 1_800_172_800n,
};

const checkOn = (network: Network, phoenixState: () => Promise<unknown>, choice = sol, price = 64_510_000n) =>
  perps({ phoenixState, price: async () => price }).check?.({
    choice,
    player: PLAYER,
    network,
    config: {} as never,
    confirm: async () => false,
  });

describe("the smallest trade, checked before the Deposit", () => {
  const btc = { ...sol, market: "BTC" as const, leverage: 2 as const, principal: 7_000_000n };

  it("lets a $7 trade through when it buys a lot: BTC at $50,577", async () => {
    expect(await checkOn("devnet", async () => fresh, btc, 50_577_000_000n)).toMatchObject({ ok: true });
  });

  it("refuses it when one BTC lot costs $20, with what the trade needs", async () => {
    expect(await checkOn("devnet", async () => fresh, btc, 200_000_000_000n)).toEqual({
      ok: false,
      message: "A BTC trade at 2x needs $10.20. More leverage needs less, and another market may.",
    });
    expect(
      await checkOn(
        "mainnet",
        async () => fresh,
        { ...btc, leverage: 10, principal: 5_000_000n },
        2_000_000_000_000n,
      ),
    ).toEqual({
      ok: false,
      message: "A BTC trade at 10x needs $20.40. Another market may need less.",
    });
  });

  it("stops before the Deposit when the price cannot be read", async () => {
    const check = perps({
      price: async () => {
        throw new Error("no price");
      },
    }).check;
    expect(
      await check?.({
        choice: btc,
        player: PLAYER,
        network: "devnet",
        config: {} as never,
        confirm: async () => false,
      }),
    ).toEqual({ ok: false, message: "We could not read the BTC price. Try again in a moment." });
  });
});

describe("the Phoenix check before the Deposit", () => {
  it("refuses a SOL Loan when the Player already holds a SOL position on Phoenix", async () => {
    expect(await checkOn("mainnet", async () => trading)).toEqual({
      ok: false,
      message:
        "You already have a SOL position on Phoenix. Choose another market, or close that position first.",
    });
  });

  it("lets an ETH Loan through for the same Player, and any Loan for a wallet new to Phoenix", async () => {
    expect(await checkOn("mainnet", async () => trading, { ...sol, market: "ETH" })).toMatchObject({
      ok: true,
    });
    expect(await checkOn("mainnet", async () => fresh)).toMatchObject({ ok: true });
  });

  it("stops before the Deposit when Phoenix cannot be read", async () => {
    const down = async () => {
      throw new Error("Phoenix answered 503");
    };
    expect(await checkOn("mainnet", down)).toEqual({
      ok: false,
      message: "We could not reach Phoenix, where the trade is placed. Try again in a moment.",
    });
  });

  it("never asks Phoenix on devnet, where the trade is practice", async () => {
    const phoenixState = vi.fn(async () => trading);
    expect(await checkOn("devnet", phoenixState)).toMatchObject({ ok: true });
    expect(phoenixState).not.toHaveBeenCalled();
  });
});
