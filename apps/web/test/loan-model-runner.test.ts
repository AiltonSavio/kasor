import { describe, expect, it } from "vitest";
import { fixturePorts, manualClock } from "../src/lib/loanModel/fixtures";
import { openLoanModel } from "../src/lib/loanModel/runner";
import type { OpenLoan } from "../src/lib/loans";
import { type SimulatedTrade, saveTrade } from "../src/lib/trade";

const T = 1_800_000_000_000;
const SEC = BigInt(T / 1000);
const CARD = "So11111111111111111111111111111111111111112";
const ANA = "AnaWa11et1111111111111111111111111111111111";
const loan: OpenLoan = {
  address: "Loan1111111111111111111111111111111111111111" as never,
  state: "drawn",
  standard: "core",
  card: CARD as never,
  player: ANA as never,
  loanNumber: 7n,
  principal: 30_000_000n,
  fee: 300_000n,
  floor: 38_000_000n,
  windowEnd: SEC + 86_400n,
  deadline: SEC + 7_200n,
  depositedAt: SEC - 600n,
  drawnAt: SEC - 500n,
  recoveryAt: SEC + 82_800n,
};
const info = {
  standard: "core",
  borrowable: true,
  address: CARD,
  name: "Otter",
  imageUrl: undefined,
  owner: ANA,
} as const;
const trade: SimulatedTrade = {
  simulated: true,
  card: CARD,
  loanNumber: 7n,
  market: "SOL",
  side: "long",
  leverage: 5,
  collateral: 30_000_000n,
  status: "open",
  requestedAt: T - 60_000,
  entryPrice: 140_000_000n,
  filledAt: T - 60_000,
};

describe("the runner", () => {
  it("an open Loan with a practice trade: the Loan and the price every 10 s, the candles every minute", async () => {
    const clock = manualClock(T);
    const ports = fixturePorts({ clock, loan, info, claim: 0n, price: 147_000_000n });
    saveTrade(trade, ports.store);
    const model = openLoanModel({ card: CARD, viewer: ANA }, ports);
    model.start();
    await clock.advance(0);
    expect(model.get()).toMatchObject({ kind: "open", venue: { key: "practice", price: 147_000_000n } });
    const first = { ...ports.calls };
    await clock.advance(60_000);
    const minute = Object.fromEntries(
      Object.entries(ports.calls).map(([k, n]) => [k, n - (first[k as keyof typeof first] ?? 0)]),
    );
    expect(minute).toMatchObject({ loan: 6, card: 0, claim: 0, usdc: 0, lastExit: 0, price: 6, candles: 1 });
    model.stop();
    await clock.advance(60_000);
    expect(ports.calls.loan).toBe(first.loan + 6);
  });

  it("follows the Loan to closed: the Card read again, then the Claim account and the last Exit, once", async () => {
    const clock = manualClock(T);
    const ports = fixturePorts({ clock, loan, info, claim: 0n });
    const model = openLoanModel({ card: CARD, viewer: ANA }, ports);
    model.start();
    await clock.advance(0);
    ports.set({ loan: null, claim: 20_700_000n, info: { ...info, owner: "CC" } });
    await clock.advance(10_000);
    expect(model.get()).toMatchObject({ kind: "closed", claim: 20_700_000n, how: { kind: "none" } });
    const after = { ...ports.calls };
    await clock.advance(60_000);
    expect(ports.calls).toEqual(after);
  });

  it("a read that answers after a newer one is dropped", async () => {
    const clock = manualClock(T);
    const ports = fixturePorts({ clock, loan, info, claim: 0n });
    const model = openLoanModel({ card: CARD, viewer: ANA }, ports);
    model.start();
    await clock.advance(0);
    const slow = ports.hold("loan");
    await clock.advance(10_000);
    await clock.advance(1);
    ports.set({ loan: null });
    await model.readNow("loan");
    await clock.advance(0);
    slow.release({ ...loan });
    await clock.advance(0);
    expect(model.get().kind).toBe("closed");
  });
});
