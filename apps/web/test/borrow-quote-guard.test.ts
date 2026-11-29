// The borrow run asks for a bet's terms again before the Card is deposited: a quote below the minimum the ticket showed is
// put to the Player while nothing is owed, and a no ends the run with nothing signed. (Seeker run 2026-11-26: a bet shown at
// 46 cents paying $10.58 was opened at 58 cents paying $8.39 after the Loan had already been drawn.)
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const deposit = vi.fn();
const quoteAsked = vi.fn();
vi.mock("../src/lib/txs", () => ({ deposit: (...a: unknown[]) => deposit(...a), custodyOf: vi.fn() }));
vi.mock("../src/lib/draw", async (importActual) => ({
  ...(await importActual<typeof import("../src/lib/draw")>()),
  requestCustodyQuote: vi.fn(async () => {
    quoteAsked();
    throw new Error("REACHED_THE_QUOTE");
  }),
}));

import { SPEC_LIMITS } from "../src/lib/borrow";
import { runBorrow } from "../src/lib/borrowRun";
import type { PredictChoice, PredictOption } from "../src/lib/predict/markets";
import { placeSimulatedBet } from "../src/lib/predict/sim";
import { acceptTerms, simTerms } from "../src/lib/predict/terms";
import type { BetFigures } from "../src/lib/predictRun";

const NOW = 1_800_000_000n;
const PLAYER = "11111111111111111111111111111111";
const reveal = {
  card: {
    address: "So11111111111111111111111111111111111111112",
    name: "Shanks",
    imageUrl: "",
    insuredValue: 16,
    rarity: "Common",
  },
  buyback: 13_000_000n,
  buybackEndsAt: new Date(Number(NOW + 3n * 86_400n) * 1000),
  packType: "onepiece_25",
} as never;
const DOWN: PredictOption = {
  marketId: "POLY-BTC-5M-DOWN",
  label: "Down",
  yesPriceUsd: 460_000n,
  noPriceUsd: null,
  closeTime: NOW + 300n,
};
const round: PredictChoice = {
  eventId: "btc-5m",
  title: "Bitcoin Up or Down",
  kind: "crypto",
  closeTime: DOWN.closeTime,
  options: [{ ...DOWN, marketId: "POLY-BTC-5M-UP", label: "Up", yesPriceUsd: 550_000n }, DOWN],
  fill: "keeper",
  minOrder: 5_000_000n,
  maxOrder: null,
};
const accepted = acceptTerms(
  simTerms(placeSimulatedBet({ market: DOWN, side: "yes", amount: 5_000_000n, now: NOW })),
);

const run = (price: bigint, confirmBet: (f: BetFigures) => Promise<boolean>) =>
  runBorrow({
    wallet: { name: "Test wallet", address: PLAYER as never, signTransaction: vi.fn() } as never,
    limits: { limits: SPEC_LIMITS, source: "chain" },
    reveal,
    resume: false,
    choice: {
      principal: 5_000_000n,
      minDeadline: NOW + 2n * 86_400n,
      title: round.title,
      pick: { choice: round, option: DOWN, side: "yes", amount: 5_000_000n, outcomeLabel: "Down", accepted },
    },
    onProgress: () => {},
    ask: async () => ({ refused: false }),
    loadDeps: async () => ({ config: {} as never, lookupTables: {}, collection: PLAYER as never }),
    readCard: async () => ({
      standard: "core",
      borrowable: true,
      address: "x",
      name: "Shanks",
      imageUrl: undefined,
      owner: PLAYER,
    }),
    confirmBet,
    betDeps: {
      now: () => NOW,
      getMarket: async () => ({
        open: true,
        closeTime: DOWN.closeTime,
        yesPriceUsd: price,
        noPriceUsd: null,
        result: null,
      }),
    },
  });

beforeEach(() => {
  deposit.mockReset();
  quoteAsked.mockReset();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(Number(NOW) * 1000);
});
afterEach(() => vi.useRealTimers());

describe("a bet's quote is checked before the Card is deposited", () => {
  it("a stable quote goes on to the Deposit without a question", async () => {
    const confirm = vi.fn(async () => true);
    const out = await run(460_000n, confirm);
    expect(confirm).not.toHaveBeenCalled();
    expect(deposit).toHaveBeenCalledTimes(1);
    expect(quoteAsked).toHaveBeenCalledTimes(1);
    expect(out).toMatchObject({ ok: false, deposited: true, message: "REACHED_THE_QUOTE" });
  });

  it("a worse quote is shown first, and a no ends the run with nothing deposited and nothing borrowed", async () => {
    const confirm = vi.fn(async () => false);
    const out = await run(580_000n, confirm);
    expect(confirm).toHaveBeenCalledTimes(1);
    expect((confirm.mock.calls[0] as unknown[])[0]).toMatchObject({
      stage: "before-loan",
      priceUsd: 580_000n,
      payoutUsd: 8_390_000n,
      accepted,
    });
    expect(deposit).not.toHaveBeenCalled();
    expect(quoteAsked).not.toHaveBeenCalled();
    expect(out).toEqual({
      ok: false,
      deposited: false,
      cancelled: true,
      message: "No bet was placed and nothing was borrowed.",
    });
  });

  it("a worse quote the Player agrees to goes on to the Deposit", async () => {
    await run(580_000n, async () => true);
    expect(deposit).toHaveBeenCalledTimes(1);
  });

  it("after a cancel the same ticket runs again: the quote is back, so no question and the Deposit is signed", async () => {
    await run(580_000n, async () => false);
    expect(deposit).not.toHaveBeenCalled();
    const confirm = vi.fn(async () => true);
    await run(460_000n, confirm);
    expect(confirm).not.toHaveBeenCalled();
    expect(deposit).toHaveBeenCalledTimes(1);
  });
});
