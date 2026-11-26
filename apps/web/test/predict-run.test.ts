import { describe, expect, it, vi } from "vitest";
import type { PredictChoice, PredictOption } from "../src/lib/predict/markets";
import { decodeBet, encodeBet, type StoredBet } from "../src/lib/predict/store";
import { nextPollDelayMs, readBetState, runBet, runClaim } from "../src/lib/predictRun";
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

  it("falls back to the listed price when the market cannot be read", async () => {
    const saved: StoredBet[] = [];
    const d = {
      ...deps(saved),
      getMarket: async () => {
        throw new Error("down");
      },
    };
    await runBet({
      wallet: wallet(),
      card: CARD,
      loanNumber: 7n,
      pick,
      title: "t",
      network: "devnet",
      onProgress: () => {},
      deps: d,
    });
    expect(saved[0].kind === "stand-in" && saved[0].bet.priceUsd).toBe(710_000n);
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
    expect(first.state).toMatchObject({ kind: "won", claim: "claim-needed" });
    // the first time the result is seen is remembered, so the next read does not move it
    const remembered = saved.at(-1) as StoredBet;
    expect(remembered.kind === "stand-in" && remembered.resolvedAt).toBe(option.closeTime + 20n);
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

describe("the price moved between choosing and approving", () => {
  const placedFigures = {
    contractsMicro: BigInt(build.order.contractsMicro),
    feeUsd: BigInt(build.order.estimatedTotalFeeUsd),
  };
  const run = async (
    shown: { contractsMicro: bigint; feeUsd: bigint | null } | undefined,
    confirm: ((f: unknown) => Promise<boolean>) | undefined,
  ) => {
    const w = wallet();
    const send = vi.fn(async () => "S");
    const out = await runBet({
      wallet: w,
      card: CARD,
      loanNumber: 7n,
      pick: { ...pick, shown },
      title: "t",
      network: "mainnet",
      onProgress: () => {},
      confirm: confirm as never,
      deps: { fetch: (async () => res(200, build)) as never, send, save: () => {}, now: () => T0 },
    });
    return { out, w, send };
  };

  it("does not ask again when the build matches what was shown", async () => {
    const confirm = vi.fn(async () => true);
    const { out } = await run({ ...placedFigures }, confirm);
    expect(out.ok).toBe(true);
    expect(confirm).not.toHaveBeenCalled();
  });

  it("asks with the build's own figures when they differ, and signs nothing if the Player says no", async () => {
    const confirm = vi.fn(async () => false);
    const { out, w, send } = await run({ contractsMicro: 6_000_000n, feeUsd: 100_000n }, confirm);
    expect(confirm).toHaveBeenCalledTimes(1);
    expect((confirm.mock.calls[0] as unknown[])[0]).toMatchObject({
      contractsMicro: placedFigures.contractsMicro,
      feeUsd: placedFigures.feeUsd,
      payoutUsd: BigInt(build.order.payoutUsd),
      moved: true,
    });
    expect(out.ok).toBe(false);
    expect(w.signed).toHaveLength(0);
    expect(send).not.toHaveBeenCalled();
    if (!out.ok) expect(out.message).toMatch(/not placed/i);
  });

  it("signs after the Player confirms the new figures", async () => {
    const { out, w } = await run({ contractsMicro: 6_000_000n, feeUsd: 100_000n }, async () => true);
    expect(out.ok).toBe(true);
    expect(w.signed).toHaveLength(1);
  });

  it("asks when nothing was shown, as before any build the fee is not known", async () => {
    const confirm = vi.fn(async () => true);
    await run(undefined, confirm);
    expect(confirm).toHaveBeenCalledTimes(1);
  });

  it("a small difference in contracts is not a move; a fee more than a cent higher is", async () => {
    const same = vi.fn(async () => true);
    await run({ contractsMicro: placedFigures.contractsMicro + 50_000n, feeUsd: placedFigures.feeUsd }, same);
    expect(same).not.toHaveBeenCalled();
    const fee = vi.fn(async () => true);
    await run({ contractsMicro: placedFigures.contractsMicro, feeUsd: placedFigures.feeUsd - 20_000n }, fee);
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
