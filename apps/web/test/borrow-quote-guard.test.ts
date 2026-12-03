import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { openBorrowSession } from "../src/lib/borrowSession/session";
import { followUps } from "../src/lib/followUps";
import type { PredictChoice, PredictOption } from "../src/lib/predict/markets";
import { placeSimulatedBet } from "../src/lib/predict/sim";
import { acceptTerms, simTerms } from "../src/lib/predict/terms";
import type { ChoiceOf } from "../src/lib/ticketChoice";
import { borrow as borrowMove, CARD, fakePorts, fakeWallet, until } from "./helpers/borrow-ports";

const NOW = 1_800_000_000n;
const reveal = {
  card: { address: CARD, name: "Shanks", imageUrl: "", insuredValue: 16, rarity: "Common" },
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
const CHOICE: ChoiceOf<"predict"> = {
  kind: "predict",
  principal: 5_000_000n,
  minDeadline: NOW + 2n * 86_400n,
  title: round.title,
  pick: { choice: round, option: DOWN, side: "yes", amount: 5_000_000n, outcomeLabel: "Down", accepted },
};

/** The Borrow's session with the market at `price`, stopping at Collector Crypt's Quote, which it counts. */
function ticket(price: () => bigint) {
  const f = fakePorts({
    followUps: {
      predict: followUps({
        predict: {
          now: () => NOW,
          getMarket: async () => ({
            open: true,
            closeTime: DOWN.closeTime,
            yesPriceUsd: price(),
            noPriceUsd: null,
            result: null,
          }),
        },
      }).predict,
    },
  });
  let quotesAsked = 0;
  f.ports.custody.quote = async () => {
    quotesAsked++;
    throw new Error("REACHED_THE_QUOTE");
  };
  const session = openBorrowSession(CARD, f.ports, fakeWallet().wallet);
  const borrow = async () => {
    await until(session, (s) => s.at === "idle" || s.at === "gone");
    session.act({ ...borrowMove(CHOICE), reveal });
  };
  return { f, session, borrow, quotesAsked: () => quotesAsked };
}

const deposits = (log: string[]) => log.filter((l) => l === "deposit").length;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(Number(NOW) * 1000);
});
afterEach(() => vi.useRealTimers());

describe("a bet's quote is checked before the Card is deposited", () => {
  it("a stable quote goes on to the Deposit without a question", async () => {
    const t = ticket(() => 460_000n);
    await t.borrow();
    const out = await until(t.session, (s) => s.at === "stopped" || s.at === "asking");
    expect(out).toMatchObject({
      at: "stopped",
      borrowed: false,
      why: "failed",
      message: "REACHED_THE_QUOTE",
    });
    expect(deposits(t.f.log)).toBe(1);
    expect(t.quotesAsked()).toBe(1);
  });

  it("a worse quote is shown first, and a no ends the run with nothing deposited and nothing borrowed", async () => {
    const t = ticket(() => 580_000n);
    await t.borrow();
    const asking = await until(t.session, (s) => s.at === "asking");
    expect(asking).toMatchObject({
      at: "asking",
      step: "secure",
      figures: { stage: "before-loan", priceUsd: 580_000n, payoutUsd: 8_390_000n, accepted },
    });
    t.session.act("no");
    expect(await until(t.session, (s) => s.at === "gone")).toEqual({
      at: "gone",
      to: { to: "ticket" },
      deposited: false,
    });
    expect(deposits(t.f.log)).toBe(0);
    expect(t.quotesAsked()).toBe(0);
  });

  it("a worse quote the Player agrees to goes on to the Deposit", async () => {
    const t = ticket(() => 580_000n);
    await t.borrow();
    await until(t.session, (s) => s.at === "asking");
    t.session.act("yes");
    await until(t.session, (s) => s.at === "stopped");
    expect(deposits(t.f.log)).toBe(1);
  });

  it("after a cancel the same ticket runs again: the quote is back, so no question and the Deposit is signed", async () => {
    let price = 580_000n;
    const t = ticket(() => price);
    await t.borrow();
    await until(t.session, (s) => s.at === "asking");
    t.session.act("no");
    await until(t.session, (s) => s.at === "gone");
    expect(deposits(t.f.log)).toBe(0);
    price = 460_000n;
    await t.borrow();
    expect(await until(t.session, (s) => s.at === "stopped" || s.at === "asking")).toMatchObject({
      at: "stopped",
    });
    expect(deposits(t.f.log)).toBe(1);
  });
});
