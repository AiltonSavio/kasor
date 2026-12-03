// Ticket 68: on mainnet a perp Loan is refused before the Deposit when the Player already holds a Phoenix position in the
// Loan's market (Ailton, 2026-11-30: "Refuse before the Loan"), and when Phoenix cannot be read. Devnet never asks Phoenix.
import { afterEach, describe, expect, it, vi } from "vitest";
import { SPEC_LIMITS } from "../src/lib/borrow";
import fresh from "./fixtures/phoenix-trader-state-fresh.json";
import trading from "./fixtures/phoenix-trader-state-sol-short.json";

const NOW = 1_800_000_000n;
const PLAYER = "11111111111111111111111111111111";
const reveal = {
  card: {
    address: "So11111111111111111111111111111111111111112",
    name: "Card",
    imageUrl: "",
    insuredValue: 50,
  },
  buyback: 51_000_000n,
  buybackEndsAt: new Date(Number(NOW + 3n * 86_400n) * 1000),
  packType: "x",
} as never;
const sol = {
  principal: 30_000_000n,
  market: "SOL",
  side: "long",
  leverage: 3,
  minDeadline: NOW + 2n * 86_400n,
} as never;

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
});

async function preflightOn(
  network: "devnet" | "mainnet",
  phoenixState: () => Promise<unknown>,
  choice = sol,
) {
  vi.resetModules();
  vi.stubEnv("NEXT_PUBLIC_NETWORK", network);
  // a mainnet build is always given its RPC (src/lib/rpcSetting.ts)
  vi.stubEnv("NEXT_PUBLIC_RPC_URL", "https://rpc.example");
  const { preflight } = await import("../src/lib/borrowRun");
  return preflight({
    player: PLAYER,
    limits: { limits: SPEC_LIMITS, source: "chain" } as never,
    reveal,
    choice,
    now: NOW,
    phoenixState,
    readCard: async () => ({ standard: "core", borrowable: true }) as never,
    loadDeps: async () => ({ config: {} as never, lookupTables: {}, collection: PLAYER as never }),
    ask: async () => ({ refused: false }),
  });
}

describe("the Phoenix check before the Deposit", () => {
  it("refuses a SOL Loan when the Player already holds a SOL position on Phoenix", async () => {
    expect(await preflightOn("mainnet", async () => trading)).toMatchObject({
      ok: false,
      message:
        "You already have a SOL position on Phoenix. Choose another market, or close that position first.",
    });
  });

  it("lets an ETH Loan through for the same Player, and any Loan for a wallet new to Phoenix", async () => {
    const eth = { ...(sol as object), market: "ETH" } as never;
    expect(await preflightOn("mainnet", async () => trading, eth)).toMatchObject({ ok: true });
    expect(await preflightOn("mainnet", async () => fresh)).toMatchObject({ ok: true });
  });

  it("stops before the Deposit when Phoenix cannot be read", async () => {
    const down = async () => {
      throw new Error("Phoenix answered 503");
    };
    expect(await preflightOn("mainnet", down)).toMatchObject({
      ok: false,
      message: "We could not reach Phoenix, where the trade is placed. Try again in a moment.",
    });
  });

  it("never asks Phoenix on devnet, where the trade is practice", async () => {
    const phoenixState = vi.fn(async () => trading);
    expect(await preflightOn("devnet", phoenixState)).toMatchObject({ ok: true });
    expect(phoenixState).not.toHaveBeenCalled();
  });
});
