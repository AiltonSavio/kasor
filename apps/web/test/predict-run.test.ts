import { describe, expect, it, vi } from "vitest";
import type { PredictChoice, PredictOption } from "../src/lib/predict/markets";
import { placeSimulatedBet } from "../src/lib/predict/sim";
import { decodeBet, encodeBet, type StoredBet } from "../src/lib/predict/store";
import { type AcceptedTerms, acceptTerms, simTerms } from "../src/lib/predict/terms";
import {
  type BetPick,
  type ConfirmBet,
  checkBetBeforeLoan,
  nextPollDelayMs,
  readBetState,
  runBet,
  runClaim,
} from "../src/lib/predictRun";
import build from "./fixtures/predict-order-build-full.json";

const OWNER = "Hk8L4ScWRYhtEbTcZDVfPwuAA1hqQaK7ShqH2ZKEShab";
const CARD = "CardCardCardCardCardCardCardCardCardCard111";
const T0 = 1_795_000_000n;
const option: PredictOption = {
  marketId: "POLY-7260384-0",
  label: "Home",
  yesPriceUsd: 710_000n,
  noPriceUsd: null,
  closeTime: T0 + 10n * 3600n,
};
const choice: PredictChoice = {
  eventId: "e",
  title: "A game",
  kind: "sports",
  closeTime: option.closeTime,
  options: [option, { ...option, marketId: "POLY-7260384-1", label: "Away", yesPriceUsd: 300_000n }],
  fill: "keeper",
  minOrder: 5_000_000n,
  maxOrder: null,
};
const pick = { choice, option, side: "yes" as const, amount: 5_000_000n };

function wallet() {
  const signed: Uint8Array[] = [];
  return {
    name: "Test wallet",
    address: OWNER as never,
    signed,
    signTransaction: async (tx: Uint8Array) => {
      signed.push(tx);
      return tx;
    },
  };
}
const res = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });
/** For tests about something other than the terms: the Player agrees to whatever is on offer. */
const yes = async () => true;

describe("placing a bet on the real route", () => {
  it("builds, checks, asks the wallet once, sends, and remembers the bet", async () => {
    const w = wallet();
    const send = vi.fn(async () => "SigSigSig");
    const saved: StoredBet[] = [];
    const steps: { step: string; approving: boolean }[] = [];
    const fetchFn = vi.fn(async () => res(200, build)) as unknown as typeof fetch;
    const out = await runBet({
      wallet: w,
      card: CARD,
      loanNumber: 7n,
      pick,
      title: "A game",
      network: "mainnet",
      onProgress: (p) => steps.push(p),
      confirm: yes,
      deps: { fetch: fetchFn, send, save: (b) => saved.push(b), now: () => T0 },
    });
    expect(out.ok).toBe(true);
    expect(w.signed).toHaveLength(1);
    expect(send).toHaveBeenCalledTimes(1);
    expect(saved).toHaveLength(1);
    const bet = saved[0];
    expect(bet.kind).toBe("order");
    if (bet.kind === "order") {
      expect(bet.orderPubkey).toBe(build.order.orderPubkey);
      expect(bet.contractsMicro).toBe(BigInt(build.order.contractsMicro));
      expect(bet.feeUsd).toBe(BigInt(build.order.estimatedTotalFeeUsd));
      expect(bet.amount).toBe(5_000_000n);
      expect(bet.signature).toBe("SigSigSig");
    }
    // the wait's third step, with the wallet asked once
    expect(steps.every((p) => p.step === "place")).toBe(true);
    expect(steps.filter((p) => p.approving)).toHaveLength(1);
  });

  it("sends the request the Player's pick implies", async () => {
    const fetchFn = vi.fn(async () => res(200, build));
    await runBet({
      wallet: wallet(),
      card: CARD,
      loanNumber: 7n,
      pick,
      title: "t",
      network: "mainnet",
      onProgress: () => {},
      confirm: yes,
      deps: { fetch: fetchFn as never, send: async () => "S", save: () => {}, now: () => T0 },
    });
    const [url, init] = fetchFn.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://api.jup.ag/prediction/v1/orders");
    expect(JSON.parse(init.body as string)).toMatchObject({
      ownerPubkey: OWNER,
      marketId: "POLY-7260384-0",
      isYes: true,
      isBuy: true,
      depositAmount: "5000000",
    });
  });

  it("never asks the wallet when the transaction fails the check", async () => {
    const w = wallet();
    const send = vi.fn();
    const bad = { ...build, order: { ...build.order, positionPubkey: "11111111111111111111111111111111" } };
    const out = await runBet({
      wallet: w,
      card: CARD,
      loanNumber: 7n,
      pick,
      title: "t",
      network: "mainnet",
      onProgress: () => {},
      confirm: yes,
      deps: { fetch: (async () => res(200, bad)) as never, send, save: () => {}, now: () => T0 },
    });
    expect(out.ok).toBe(false);
    expect(w.signed).toHaveLength(0);
    expect(send).not.toHaveBeenCalled();
    if (!out.ok) expect(out.message).toMatch(/Nothing was signed/);
  });

  it("says in plain words why the API refused, naming no vendor", async () => {
    const cases: [number, object, RegExp][] = [
      [400, { code: "INSUFFICIENT_FUNDS" }, /enough USDC/],
      [400, { code: "kalshi_buys_disabled" }, /cannot be bought/],
      [400, { code: "no_shares_available" }, /selling/],
      [403, {}, /not available where you are/],
      [429, {}, /few seconds/],
    ];
    for (const [status, body, words] of cases) {
      const w = wallet();
      const out = await runBet({
        wallet: w,
        card: CARD,
        loanNumber: 7n,
        pick,
        title: "t",
        network: "mainnet",
        onProgress: () => {},
        confirm: yes,
        deps: {
          fetch: (async () => res(status, body)) as never,
          send: async () => "S",
          save: () => {},
          now: () => T0,
        },
      });
      expect(out.ok).toBe(false);
      if (!out.ok) {
        expect(out.message).toMatch(words);
        expect(out.message).not.toMatch(/jupiter|polymarket|kalshi|solana|keeper/i);
      }
      expect(w.signed).toHaveLength(0);
    }
  });

  it("stops without asking when the network cannot be reached", async () => {
    const w = wallet();
    const out = await runBet({
      wallet: w,
      card: CARD,
      loanNumber: 7n,
      pick,
      title: "t",
      network: "mainnet",
      onProgress: () => {},
      confirm: yes,
      deps: {
        fetch: (async () => {
          throw new Error("offline");
        }) as never,
        send: async () => "S",
        save: () => {},
        now: () => T0,
      },
    });
    expect(out.ok).toBe(false);
    expect(w.signed).toHaveLength(0);
  });

  it("refuses a bet above the amount the Loan paid out, before asking anyone", async () => {
    const fetchFn = vi.fn();
    const out = await runBet({
      wallet: wallet(),
      card: CARD,
      loanNumber: 7n,
      pick: { ...pick, amount: 40_000_000n },
      available: 30_000_000n,
      title: "t",
      network: "mainnet",
      onProgress: () => {},
      confirm: yes,
      deps: { fetch: fetchFn as never, send: async () => "S", save: () => {}, now: () => T0 },
    });
    expect(out.ok).toBe(false);
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it("does not send a round while the rounds switch is off", async () => {
    const roundChoice: PredictChoice = { ...choice, kind: "round", fill: "instant", maxOrder: 250_000_000n };
    const fetchFn = vi.fn();
    const out = await runBet({
      wallet: wallet(),
      card: CARD,
      loanNumber: 7n,
      pick: { ...pick, choice: roundChoice },
      title: "t",
      network: "mainnet",
      onProgress: () => {},
      confirm: yes,
      deps: { fetch: fetchFn as never, send: async () => "S", save: () => {}, now: () => T0 },
    });
    expect(out.ok).toBe(false);
    expect(fetchFn).not.toHaveBeenCalled();
  });
});

describe("placing a bet in the sandbox", () => {
  const live = {
    open: true,
    closeTime: option.closeTime,
    yesPriceUsd: 700_000n,
    noPriceUsd: null,
    result: null,
  };
  const deps = (saved: StoredBet[]) => ({
    fetch: vi.fn() as never,
    getMarket: async () => live,
    send: vi.fn() as never,
    save: (b: StoredBet) => saved.push(b),
    now: () => T0,
  });

  it("buys at the market's current price, asks the wallet for nothing, and sends nothing", async () => {
    const w = wallet();
    const saved: StoredBet[] = [];
    const d = deps(saved);
    const out = await runBet({
      wallet: w,
      card: CARD,
      loanNumber: 7n,
      pick,
      title: "A game",
      network: "devnet",
      onProgress: () => {},
      confirm: yes,
      deps: d,
    });
    expect(out.ok).toBe(true);
    expect(w.signed).toHaveLength(0);
    expect(d.send).not.toHaveBeenCalled();
    const bet = saved[0];
    expect(bet.kind).toBe("stand-in");
    if (bet.kind === "stand-in") {
      expect(bet.bet.priceUsd).toBe(700_000n); // the live price, not the one in the list
      expect(bet.bet.simulated).toBe(true);
    }
  });

  it("places nothing at the listed price when the market cannot be read, after asking again past the rate limit", async () => {
    const saved: StoredBet[] = [];
    const waits: number[] = [];
    let reads = 0;
    const out = await runBet({
      wallet: wallet(),
      card: CARD,
      loanNumber: 7n,
      pick,
      title: "t",
      network: "devnet",
      onProgress: () => {},
      confirm: yes,
      deps: {
        ...deps(saved),
        getMarket: async () => {
          reads++;
          throw new Error("429");
        },
        sleep: async (ms) => void waits.push(ms),
      },
    });
    expect(reads).toBe(3);
    expect(waits).toEqual([2_300, 2_300]);
    expect(saved).toHaveLength(0);
    expect(out).toEqual({
      ok: false,
      message:
        "We could not read this market's price just now. Try again in a moment. The bet was not placed. The USDC you borrowed is in your wallet.",
    });
  });

  it("a read that fails once is asked again, and the bet is placed at the price it then gives", async () => {
    const saved: StoredBet[] = [];
    let reads = 0;
    const out = await runBet({
      wallet: wallet(),
      card: CARD,
      loanNumber: 7n,
      pick,
      title: "t",
      network: "devnet",
      onProgress: () => {},
      confirm: yes,
      deps: {
        ...deps(saved),
        getMarket: async () => {
          if (reads++ === 0) throw new Error("429");
          return live;
        },
        sleep: async () => {},
      },
    });
    expect(out.ok).toBe(true);
    expect(saved[0].kind === "stand-in" && saved[0].bet.priceUsd).toBe(700_000n);
  });

  it("a market with no price for the chosen side takes no bet, whatever the list said", async () => {
    const saved: StoredBet[] = [];
    const out = await runBet({
      wallet: wallet(),
      card: CARD,
      loanNumber: 7n,
      pick,
      title: "t",
      network: "devnet",
      onProgress: () => {},
      confirm: yes,
      deps: { ...deps(saved), getMarket: async () => ({ ...live, yesPriceUsd: null }) },
    });
    expect(out.ok).toBe(false);
    expect(saved).toHaveLength(0);
  });

  it("goes through the states of a real bet as time passes and the real result arrives", async () => {
    const saved: StoredBet[] = [];
    await runBet({
      wallet: wallet(),
      card: CARD,
      loanNumber: 7n,
      pick,
      title: "t",
      network: "devnet",
      onProgress: () => {},
      confirm: yes,
      deps: deps(saved),
    });
    const bet = saved[0];
    const read = (now: bigint, market: object) =>
      readBetState(bet, {
        now: () => now,
        getMarket: (async () => market) as never,
        save: (b: StoredBet) => saved.push(b),
      } as never);
    expect((await read(T0, live)).state).toEqual({ kind: "unfilled" });
    expect((await read(T0 + 60n, live)).state.kind).toBe("open");
    const closed = { ...live, open: false };
    expect((await read(option.closeTime + 10n, closed)).state.kind).toBe("awaiting-result");
    const won = { ...closed, result: "yes" as const };
    const first = await read(option.closeTime + 20n, won);
    expect(first.state).toMatchObject({ kind: "won", claim: "claimed" });
    expect(first.canClaim).toBe(false);
    // the first time the result is seen is remembered, so the next read does not move it
    const remembered = saved.at(-1) as StoredBet;
    expect(remembered.kind === "stand-in" && remembered.resolvedAt).toBe(option.closeTime + 20n);
  });
});

describe("the sandbox quote is protected from the ticket to the position", () => {
  // The Seeker run of 2026-11-26: a $5 bet on Down was shown at 46 cents paying $10.58 and was opened at 58 cents paying $8.39.
  const DOWN: PredictOption = {
    marketId: "POLY-BTC-5M-DOWN",
    label: "Down",
    yesPriceUsd: 460_000n,
    noPriceUsd: null,
    closeTime: T0 + 300n,
  };
  const round: PredictChoice = {
    eventId: "btc-5m",
    title: "Bitcoin Up or Down - November 26, 7:40PM-7:45PM ET",
    kind: "crypto",
    closeTime: DOWN.closeTime,
    options: [{ ...DOWN, marketId: "POLY-BTC-5M-UP", label: "Up", yesPriceUsd: 550_000n }, DOWN],
    fill: "keeper",
    minOrder: 5_000_000n,
    maxOrder: null,
  };
  const shown = placeSimulatedBet({ market: DOWN, side: "yes", amount: 5_000_000n, now: T0 });
  const accepted = acceptTerms(simTerms(shown));
  const downPick: BetPick = {
    choice: round,
    option: DOWN,
    side: "yes",
    amount: 5_000_000n,
    outcomeLabel: "Down",
    accepted,
  };
  const marketAt = (yesPriceUsd: bigint) => async () => ({
    open: true,
    closeTime: DOWN.closeTime,
    yesPriceUsd,
    noPriceUsd: null,
    result: null,
  });
  const place = async (pickNow: BetPick, price: bigint, confirm: ConfirmBet | undefined) => {
    const saved: StoredBet[] = [];
    const out = await runBet({
      wallet: wallet(),
      card: CARD,
      loanNumber: 7n,
      pick: pickNow,
      title: round.title,
      network: "devnet",
      onProgress: () => {},
      confirm,
      deps: { getMarket: marketAt(price), save: (b) => saved.push(b), now: () => T0 + 20n },
    });
    return { out, saved };
  };

  it("the ticket's figures are the Seeker's: 46 cents, $10.58, fee $0.13, and a minimum of $10.26", () => {
    expect(shown.contractsMicro).toBe(10_580_000n);
    expect(shown.feeMicro).toBe(130_000n);
    expect(accepted.priceUsd).toBe(460_000n);
    expect(accepted.minPayoutUsd).toBe(10_260_000n);
  });

  it("a stable quote is placed at the accepted terms without asking", async () => {
    const confirm = vi.fn(async () => true);
    const { out, saved } = await place(downPick, 460_000n, confirm);
    expect(out.ok).toBe(true);
    expect(confirm).not.toHaveBeenCalled();
    const bet = saved[0];
    expect(bet.kind === "stand-in" && bet.bet.priceUsd).toBe(460_000n);
    expect(bet.kind === "stand-in" && bet.bet.contractsMicro).toBe(10_580_000n);
    expect(bet.kind === "stand-in" && bet.label).toBe("Down");
  });

  it("a one-cent move stays above the minimum and is placed without asking; a better price never asks", async () => {
    const confirm = vi.fn(async () => true);
    const worse = await place(downPick, 470_000n, confirm);
    expect(worse.saved[0].kind === "stand-in" && worse.saved[0].bet.contractsMicro).toBe(10_360_000n);
    const better = await place(downPick, 400_000n, confirm);
    expect(better.saved[0].kind === "stand-in" && better.saved[0].bet.contractsMicro).toBe(12_170_000n);
    expect(confirm).not.toHaveBeenCalled();
  });

  it("a worse quote (58 cents, $8.39) is shown to the Player with what they accepted, and nothing is placed if they say no", async () => {
    const confirm = vi.fn(async () => false);
    const { out, saved } = await place(downPick, 580_000n, confirm);
    expect(confirm).toHaveBeenCalledTimes(1);
    expect((confirm.mock.calls[0] as unknown[])[0]).toMatchObject({
      amount: 5_000_000n,
      label: "Down",
      priceUsd: 580_000n,
      payoutUsd: 8_390_000n,
      feeUsd: 130_000n,
      accepted,
      stage: "after-loan",
    });
    expect(out.ok).toBe(false);
    expect(saved).toHaveLength(0);
    if (!out.ok) expect(out.message).toBe("The bet was not placed. The USDC you borrowed is in your wallet.");
  });

  it("a worse quote the Player agrees to is placed at the terms they were just shown", async () => {
    const { out, saved } = await place(downPick, 580_000n, async () => true);
    expect(out.ok).toBe(true);
    expect(saved[0].kind === "stand-in" && saved[0].bet.priceUsd).toBe(580_000n);
    expect(saved[0].kind === "stand-in" && saved[0].bet.contractsMicro).toBe(8_390_000n);
  });

  it("a retry carries no accepted terms, so the Player is always shown the terms on offer first", async () => {
    const confirm = vi.fn(async () => true);
    const { out, saved } = await place({ ...downPick, accepted: undefined }, 460_000n, confirm);
    expect(confirm).toHaveBeenCalledTimes(1);
    expect((confirm.mock.calls[0] as unknown[])[0]).toMatchObject({ payoutUsd: 10_580_000n });
    expect((confirm.mock.calls[0] as { accepted?: unknown }[])[0].accepted).toBeUndefined();
    expect(out.ok).toBe(true);
    expect(saved).toHaveLength(1);
  });

  it("a market that closed while the Loan was drawn takes no bet", async () => {
    const saved: StoredBet[] = [];
    const out = await runBet({
      wallet: wallet(),
      card: CARD,
      loanNumber: 7n,
      pick: downPick,
      title: round.title,
      network: "devnet",
      onProgress: () => {},
      confirm: yes,
      deps: { getMarket: marketAt(460_000n), save: (b) => saved.push(b), now: () => DOWN.closeTime },
    });
    expect(out.ok).toBe(false);
    expect(saved).toHaveLength(0);
    if (!out.ok) expect(out.message).toMatch(/closed/);
  });

  describe("before the Loan, while nothing is owed", () => {
    const check = (price: bigint, confirm: ConfirmBet | undefined, pickNow = downPick) =>
      checkBetBeforeLoan({
        pick: pickNow,
        network: "devnet",
        confirm,
        deps: { getMarket: marketAt(price), now: () => T0 + 5n },
      });

    it("a stable quote goes on with the same accepted terms and no question", async () => {
      const confirm = vi.fn(async () => true);
      expect(await check(460_000n, confirm)).toEqual({ ok: true, pick: downPick });
      expect(confirm).not.toHaveBeenCalled();
    });

    it("a worse quote is asked before the Card is deposited; no cancels with nothing borrowed", async () => {
      const confirm = vi.fn(async () => false);
      const out = await check(580_000n, confirm);
      expect((confirm.mock.calls[0] as unknown[])[0]).toMatchObject({
        priceUsd: 580_000n,
        payoutUsd: 8_390_000n,
        accepted,
        stage: "before-loan",
      });
      expect(out).toEqual({
        ok: false,
        cancelled: true,
        message: "No bet was placed and nothing was borrowed.",
      });
    });

    it("yes makes the new terms the accepted ones, with their own minimum, for the rest of the run", async () => {
      const out = await check(580_000n, async () => true);
      expect(out.ok && out.pick.accepted).toEqual({
        priceUsd: 580_000n,
        contractsMicro: 8_390_000n,
        payoutUsd: 8_390_000n,
        feeUsd: 130_000n,
        minPayoutUsd: 8_130_000n,
      });
      // the same price after the Loan is then placed without a second question
      const confirm = vi.fn(async () => true);
      const placed = await place(out.ok ? out.pick : downPick, 580_000n, confirm);
      expect(placed.out.ok).toBe(true);
      expect(confirm).not.toHaveBeenCalled();
    });

    it("after a cancel the same ticket can be placed again once the quote is back", async () => {
      expect((await check(580_000n, async () => false)).ok).toBe(false);
      expect((await check(460_000n, undefined)).ok).toBe(true);
    });

    it("with nobody to ask, a moved quote stops the borrow", async () => {
      expect(await check(580_000n, undefined)).toMatchObject({ ok: false, cancelled: true });
    });

    it("a market that has closed stops the borrow before anything is signed", async () => {
      const out = await checkBetBeforeLoan({
        pick: downPick,
        network: "devnet",
        confirm: yes,
        deps: { getMarket: marketAt(460_000n), now: () => DOWN.closeTime + 1n },
      });
      expect(out).toEqual({ ok: false, cancelled: false, message: "This market has closed." });
    });

    it("a market that cannot be read stops the borrow: the ticket's terms are never held against themselves", async () => {
      const out = await checkBetBeforeLoan({
        pick: downPick,
        network: "devnet",
        confirm: yes,
        deps: {
          getMarket: async () => {
            throw new Error("429");
          },
          sleep: async () => {},
          now: () => T0 + 5n,
        },
      });
      expect(out).toEqual({
        ok: false,
        cancelled: false,
        message: "We could not read this market's price just now. Try again in a moment.",
      });
    });

    it("on the real route the server's quote is held against the accepted terms the same way", async () => {
      const quote = (payout: string) =>
        (async () =>
          res(200, {
            available: true,
            contractsMicro: payout,
            payoutUsd: payout,
            feeUsd: "130000",
            costUsd: "4870000",
          })) as never;
      const confirm = vi.fn(async () => false);
      const stable = await checkBetBeforeLoan({
        pick: downPick,
        network: "mainnet",
        confirm,
        deps: { fetch: quote("10580000") },
      });
      expect(stable.ok).toBe(true);
      expect(confirm).not.toHaveBeenCalled();
      const moved = await checkBetBeforeLoan({
        pick: downPick,
        network: "mainnet",
        confirm,
        deps: { fetch: quote("8390000") },
      });
      expect(moved).toMatchObject({ ok: false, cancelled: true });
      expect(confirm).toHaveBeenCalledTimes(1);
    });

    it("on the real route without a quote the check after the Loan is the only one", async () => {
      const out = await checkBetBeforeLoan({
        pick: downPick,
        network: "mainnet",
        deps: { fetch: (async () => res(200, { available: false })) as never },
      });
      expect(out).toEqual({ ok: true, pick: downPick });
    });
  });
});

describe("reading a real bet", () => {
  const stored: StoredBet = {
    kind: "order",
    card: CARD,
    loanNumber: 7n,
    owner: OWNER,
    marketId: "POLY-7260384-0",
    title: "A game",
    label: "Home",
    isYes: true,
    amount: 5_000_000n,
    closeTime: T0 + 10n * 3600n,
    placedAt: T0,
    orderPubkey: "OrderOrder",
    positionPubkey: "PositionPosition",
    contractsMicro: 5_520_000n,
    feeUsd: 126_302n,
    signature: "Sig",
  };
  const position = (over: Record<string, unknown> = {}) => ({
    pubkey: "PositionPosition",
    marketId: "POLY-7260384-0",
    isYes: true,
    contractsMicro: "5520000",
    openOrders: 0,
    claimable: false,
    claimed: false,
    marketMetadata: { status: "open", result: null },
    ...over,
  });
  const api = (status: string, positions: object[]) =>
    (async (url: string) =>
      String(url).includes("/orders/status/")
        ? res(200, { status })
        : res(200, { data: positions })) as never;

  it("is unfilled while the order waits and the position is empty or missing", async () => {
    expect((await readBetState(stored, { fetch: api("created", []) })).state).toEqual({ kind: "unfilled" });
    expect(
      (
        await readBetState(stored, {
          fetch: api("created", [position({ contractsMicro: "0", openOrders: 1 })]),
        })
      ).state,
    ).toEqual({ kind: "unfilled" });
  });

  it("is open once the position holds contracts, and shows what the build announced", async () => {
    const read = await readBetState(stored, { fetch: api("filled", [position()]) });
    expect(read.state).toEqual({ kind: "open", contractsMicro: 5_520_000n });
    expect(read.announcedContractsMicro).toBe(5_520_000n);
  });

  it("is claimable only while the API says the position is claimable", async () => {
    const closed = { status: "closed", result: "yes" };
    const waiting = await readBetState(stored, {
      fetch: api("filled", [position({ marketMetadata: closed })]),
    });
    expect(waiting.state).toMatchObject({ kind: "won", claim: "waiting" });
    expect(waiting.canClaim).toBe(false);
    const ready = await readBetState(stored, {
      fetch: api("filled", [position({ claimable: true, marketMetadata: closed })]),
    });
    expect(ready.canClaim).toBe(true);
  });

  it("a read that fails leaves the last state alone instead of guessing", async () => {
    const read = await readBetState(stored, {
      fetch: (async () => {
        throw new Error("offline");
      }) as never,
    });
    expect(read.state).toEqual({ kind: "placing" });
    expect(read.failed).toBe(true);
  });
});

describe("claiming", () => {
  const stored: StoredBet = {
    kind: "order",
    card: CARD,
    loanNumber: 7n,
    owner: OWNER,
    marketId: "m",
    title: "t",
    label: "l",
    isYes: true,
    amount: 5_000_000n,
    closeTime: T0,
    placedAt: T0,
    orderPubkey: "o",
    positionPubkey: "PositionPosition",
    contractsMicro: 1n,
    feeUsd: 1n,
    signature: "s",
  };
  it("is refused unless the API says claimable", async () => {
    const fetchFn = vi.fn();
    const out = await runClaim({
      wallet: wallet(),
      stored,
      state: { kind: "won", payoutMicro: 1n, claim: "waiting" },
      onProgress: () => {},
      deps: { fetch: fetchFn as never, send: async () => "S" },
    });
    expect(out.ok).toBe(false);
    expect(fetchFn).not.toHaveBeenCalled();
  });
});

describe("how soon to look again", () => {
  it("looks quickly while an order is placing or unfilled, slowly while a bet is open, and stops when it is over", () => {
    expect(nextPollDelayMs({ kind: "placing" })).toBeLessThanOrEqual(4_000);
    expect(nextPollDelayMs({ kind: "unfilled" })).toBeGreaterThanOrEqual(2_000);
    expect(nextPollDelayMs({ kind: "open", contractsMicro: 1n })).toBeGreaterThan(
      nextPollDelayMs({ kind: "unfilled" }) ?? 0,
    );
    expect(nextPollDelayMs({ kind: "won", payoutMicro: 1n, claim: "claimed" })).toBeNull();
    expect(nextPollDelayMs({ kind: "lost" })).toBeNull();
    expect(nextPollDelayMs({ kind: "cancelled" })).toBeNull();
    expect(nextPollDelayMs({ kind: "failed" })).toBeNull();
  });

  it("never asks more often than the keyless limit allows: one request every two seconds", () => {
    for (const kind of ["placing", "unfilled", "partly-filled"] as const) {
      const state = kind === "partly-filled" ? { kind, contractsMicro: 1n } : { kind };
      expect(nextPollDelayMs(state)).toBeGreaterThanOrEqual(2_000);
    }
  });
});

describe("a remembered bet", () => {
  it("survives a reload with every amount exact", () => {
    const bet: StoredBet = {
      kind: "order",
      card: CARD,
      loanNumber: 7n,
      owner: OWNER,
      marketId: "m",
      title: "t",
      label: "l",
      isYes: false,
      amount: 9_007_199_254_740_993n,
      closeTime: T0,
      placedAt: T0,
      orderPubkey: null,
      positionPubkey: null,
      contractsMicro: 5_520_000n,
      feeUsd: null,
      signature: "s",
    };
    expect(decodeBet(encodeBet(bet))).toEqual(bet);
  });
  it("refuses text that is not a saved bet", () => {
    expect(() => decodeBet("{}")).toThrow();
    expect(() => decodeBet("nope")).toThrow();
  });
});

describe("a round, with the rounds switch turned on for the test", () => {
  it("is sent through Jupiter's execute route with the build's context, not through our own connection", async () => {
    const { mutateRoundBuild } = await import("./helpers/predict-round-build");
    const roundBuild = mutateRoundBuild();
    const roundChoice: PredictChoice = {
      ...choice,
      kind: "round",
      fill: "instant",
      maxOrder: 250_000_000n,
      options: [{ ...option, marketId: "BISON-x-UP", label: "Up", yesPriceUsd: null }],
    };
    const calls: string[] = [];
    const fetchFn = vi.fn(async (url: string) => {
      calls.push(String(url));
      return String(url).endsWith("/execute")
        ? res(200, { status: "Success", signature: "RoundSig", error: null })
        : res(200, roundBuild);
    });
    const send = vi.fn();
    const saved: StoredBet[] = [];
    const out = await runBet({
      wallet: wallet(),
      card: CARD,
      loanNumber: 7n,
      pick: { choice: roundChoice, option: roundChoice.options[0], side: "yes", amount: 5_000_000n },
      title: "Up or down",
      network: "mainnet",
      onProgress: () => {},
      confirm: yes,
      deps: { fetch: fetchFn as never, send, save: (b) => saved.push(b), now: () => T0, roundsEnabled: true },
    });
    expect(out).toMatchObject({ ok: true });
    expect(send).not.toHaveBeenCalled();
    expect(calls.at(-1)).toBe("https://api.jup.ag/prediction/v1/execute");
    const executed = JSON.parse(
      (fetchFn.mock.calls.at(-1) as unknown as [string, RequestInit])[1].body as string,
    );
    expect(executed.context).toMatchObject({ type: "bisonfi_swap" });
    expect(typeof executed.signedTransaction).toBe("string");
    expect(saved[0].kind === "order" && saved[0].signature).toBe("RoundSig");
  });
});

describe("claiming a win", () => {
  const won = { kind: "won", payoutMicro: 5_520_000n, claim: "claim-needed" } as const;
  const stored: StoredBet = {
    kind: "order",
    card: CARD,
    loanNumber: 7n,
    owner: OWNER,
    marketId: "m",
    title: "t",
    label: "l",
    isYes: true,
    amount: 5_000_000n,
    closeTime: T0,
    placedAt: T0,
    orderPubkey: "o",
    positionPubkey: "PositionPosition",
    contractsMicro: 5_520_000n,
    feeUsd: 1n,
    signature: "s",
  };

  it("asks the wallet once for a claim that passes the check, then sends it", async () => {
    const { mutateRoundBuild } = await import("./helpers/predict-round-build");
    const w = wallet();
    const send = vi.fn(async () => "ClaimSig");
    const out = await runClaim({
      wallet: w,
      stored,
      state: won,
      onProgress: () => {},
      deps: { fetch: (async () => res(200, { transaction: mutateRoundBuild().transaction })) as never, send },
    });
    expect(out).toEqual({ ok: true });
    expect(w.signed).toHaveLength(1);
    expect(send).toHaveBeenCalledTimes(1);
  });

  it("stops before the wallet when the claim carries something it should not", async () => {
    const w = wallet();
    const out = await runClaim({
      wallet: w,
      stored,
      state: won,
      onProgress: () => {},
      deps: {
        fetch: (async () => res(200, { transaction: "AAAA" })) as never,
        send: vi.fn(),
      },
    });
    expect(out.ok).toBe(false);
    expect(w.signed).toHaveLength(0);
  });

  it("tells the Player in a sentence when the API will not build the claim", async () => {
    const out = await runClaim({
      wallet: wallet(),
      stored,
      state: won,
      onProgress: () => {},
      deps: { fetch: (async () => res(400, { message: "Market not settled yet" })) as never, send: vi.fn() },
    });
    expect(out).toMatchObject({ ok: false });
  });

  it("in the sandbox marks the bet claimed and sends nothing", async () => {
    const saved: StoredBet[] = [];
    const sim = {
      kind: "stand-in",
      card: CARD,
      loanNumber: 7n,
      owner: OWNER,
      title: "t",
      label: "l",
      amount: 5_000_000n,
      resolvedAt: T0,
      result: "yes",
      bet: {
        simulated: true,
        marketId: "m",
        isYes: true,
        placedAt: T0,
        fillsAt: T0,
        closeTime: T0,
        priceUsd: 500_000n,
        contractsMicro: 5_000_000n,
        costMicro: 2_500_000n,
        feeMicro: 60_000n,
        claimedAt: null,
      },
    } as StoredBet;
    const out = await runClaim({
      wallet: wallet(),
      stored: sim,
      state: won,
      onProgress: () => {},
      deps: { save: (b) => saved.push(b), now: () => T0 + 5n },
    });
    expect(out).toEqual({ ok: true });
    expect(saved[0].kind === "stand-in" && saved[0].bet.claimedAt).toBe(T0 + 5n);
  });
});

describe("the price moved between choosing and approving, on the real route", () => {
  const built = {
    priceUsd: null,
    contractsMicro: BigInt(build.order.contractsMicro),
    payoutUsd: BigInt(build.order.payoutUsd),
    feeUsd: BigInt(build.order.estimatedTotalFeeUsd),
  };
  const run = async (accepted: AcceptedTerms | undefined, confirm: ConfirmBet | undefined) => {
    const w = wallet();
    const send = vi.fn(async () => "S");
    const out = await runBet({
      wallet: w,
      card: CARD,
      loanNumber: 7n,
      pick: { ...pick, accepted },
      title: "t",
      network: "mainnet",
      onProgress: () => {},
      confirm,
      deps: { fetch: (async () => res(200, build)) as never, send, save: () => {}, now: () => T0 },
    });
    return { out, w, send };
  };

  it("does not ask again when the build is what was accepted", async () => {
    const confirm = vi.fn(async () => true);
    const { out } = await run(acceptTerms(built), confirm);
    expect(out.ok).toBe(true);
    expect(confirm).not.toHaveBeenCalled();
  });

  it("asks with the build's own figures when the payout is below the minimum, and signs nothing if the Player says no", async () => {
    const confirm = vi.fn(async () => false);
    const accepted = acceptTerms({ ...built, contractsMicro: 8_000_000n, payoutUsd: 8_000_000n });
    const { out, w, send } = await run(accepted, confirm);
    expect(confirm).toHaveBeenCalledTimes(1);
    expect((confirm.mock.calls[0] as unknown[])[0]).toMatchObject({
      contractsMicro: built.contractsMicro,
      feeUsd: built.feeUsd,
      payoutUsd: built.payoutUsd,
      accepted,
      stage: "after-loan",
      amount: 5_000_000n,
    });
    expect(out.ok).toBe(false);
    expect(w.signed).toHaveLength(0);
    expect(send).not.toHaveBeenCalled();
    if (!out.ok) expect(out.message).toMatch(/not placed/i);
  });

  it("signs after the Player confirms the new figures", async () => {
    const accepted = acceptTerms({ ...built, contractsMicro: 8_000_000n, payoutUsd: 8_000_000n });
    const { out, w } = await run(accepted, async () => true);
    expect(out.ok).toBe(true);
    expect(w.signed).toHaveLength(1);
  });

  it("asks when nothing was accepted, as before any build the fee is not known", async () => {
    const confirm = vi.fn(async () => true);
    await run(undefined, confirm);
    expect(confirm).toHaveBeenCalledTimes(1);
  });

  it("places nothing when the terms moved and there is nobody to ask", async () => {
    const { out, w, send } = await run(undefined, undefined);
    expect(out.ok).toBe(false);
    expect(w.signed).toHaveLength(0);
    expect(send).not.toHaveBeenCalled();
  });

  it("a payout inside the 3% the Player was shown is not a move, a better one never is; a fee more than a cent higher is", async () => {
    const within = vi.fn(async () => true);
    // accepted $6.99, minimum $6.78: the build's $6.79 is inside it
    await run(acceptTerms({ ...built, contractsMicro: 6_990_000n, payoutUsd: 6_990_000n }), within);
    expect(within).not.toHaveBeenCalled();
    const better = vi.fn(async () => true);
    await run(acceptTerms({ ...built, contractsMicro: 5_000_000n, payoutUsd: 5_000_000n }), better);
    expect(better).not.toHaveBeenCalled();
    const fee = vi.fn(async () => true);
    await run(acceptTerms({ ...built, feeUsd: built.feeUsd - 20_000n }), fee);
    expect(fee).toHaveBeenCalledTimes(1);
  });
});

describe("a bet that was not placed after the Loan paid out", () => {
  it("is remembered as not placed so the Card can say so", async () => {
    const { decodeBet, encodeBet } = await import("../src/lib/predict/store");
    const failed: StoredBet = {
      kind: "failed",
      card: CARD,
      loanNumber: 7n,
      owner: OWNER,
      message: "We could not place the bet.",
    };
    expect(decodeBet(encodeBet(failed))).toEqual(failed);
    expect((await readBetState(failed)).state).toEqual({ kind: "failed" });
  });
});
