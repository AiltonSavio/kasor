// @vitest-environment happy-dom
// Ticket 60 (Seeker, 2026-11-29 17:31): Collector Crypt keeps one Quote per Custody and Card for 10 minutes and hands the same
// one back, and the Attestor refuses a Quote with under 60 s left. A second borrow of the same Card in that Quote's last
// minute was refused after the Card had been deposited. Collector Crypt answers 403 NOT_OWNER for a Custody that does not
// hold the Card yet, so the Quote cannot be asked for before the Deposit: the run waits out a Quote it knows is nearly spent
// before the Deposit, and any Quote it is handed after it that is nearly spent, then goes on with a fresh one.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const hoisted = vi.hoisted(() => ({
  log: [] as string[],
  quotes: [] as number[],
  attest: vi.fn(),
  depositError: undefined as unknown,
}));

vi.mock("../src/lib/txs", () => ({
  deposit: vi.fn(async () => {
    if (hoisted.depositError) throw hoisted.depositError;
    hoisted.log.push("deposit");
  }),
  custodyOf: vi.fn(async () => "11111111111111111111111111111111"),
}));
vi.mock("../src/lib/loans", () => ({
  fetchLoanForCard: vi.fn(async () => ({
    state: "deposited",
    player: "11111111111111111111111111111111",
    loanNumber: 7n,
  })),
}));
vi.mock("../src/lib/draw", async (importActual) => ({
  ...(await importActual<typeof import("../src/lib/draw")>()),
  requestCustodyQuote: vi.fn(async () => {
    const expiresAt = hoisted.quotes.shift();
    if (expiresAt === undefined) throw new Error("NO_MORE_QUOTES");
    hoisted.log.push(`quote ${expiresAt}`);
    return {
      price: "100000000",
      expiresAt,
      quoteId: "1",
      destinationOwner: "x",
      memo: "",
      ed25519Instruction: { programId: "x", data: "" },
    };
  }),
  requestAttestedDraw: (...args: unknown[]) => hoisted.attest(...args),
}));

import { SPEC_LIMITS } from "../src/lib/borrow";
import { type BorrowOutcome, runBorrow } from "../src/lib/borrowRun";
import { NETWORK } from "../src/lib/config";
import {
  ATTESTOR_QUOTE_FLOOR_SECS,
  custodyQuoteKey,
  DEPOSIT_ALLOWANCE_SECS,
  FRESH_AFTER_SECS,
  keepCustodyQuote,
  keptCustodyQuoteExpiry,
  QUOTE_READY_SECS,
  realClock,
  serverClockOffset,
} from "../src/lib/quoteWait";
import { DECLINED } from "../src/lib/rpcRetry";
import type { WaitProgress } from "../src/lib/wait";

const CARD = "So11111111111111111111111111111111111111112";
const PLAYER = "11111111111111111111111111111111";
const T0 = 1_800_000_000; // unix seconds when the run starts

let nowMs = T0 * 1000;
/** How far the server's clock is ahead of this browser's, in ms. */
let offset = 0;
const clock = {
  now: () => nowMs,
  offsetMs: () => offset,
  sleep: vi.fn(async (ms: number, signal?: AbortSignal) => {
    if (signal?.aborted) throw new DOMException("stopped", "AbortError");
    hoisted.log.push(`sleep ${ms}`);
    nowMs += ms;
  }),
};

const reveal = () =>
  ({
    card: { address: CARD, name: "Shanks", imageUrl: "", insuredValue: 150, rarity: "Common" },
    buyback: 150_000_000n,
    buybackEndsAt: new Date(Date.now() + 3 * 86_400_000),
    packType: "onepiece_25",
  }) as never;

const run = (
  opts: {
    resume?: boolean;
    progress?: WaitProgress[];
    signal?: AbortSignal;
    ask?: () => Promise<never>;
  } = {},
) =>
  runBorrow({
    wallet: { name: "Demo wallet", address: PLAYER as never, signTransaction: vi.fn() } as never,
    limits: { limits: SPEC_LIMITS, source: "chain" },
    reveal: reveal(),
    resume: opts.resume ?? false,
    choice: { principal: 10_000_000n, minDeadline: 0n, market: "SOL", side: "long", leverage: 3 } as never,
    onProgress: (p) => opts.progress?.push(p),
    ask: opts.ask ?? (async () => ({ refused: false })),
    loadDeps: async () => ({ config: {} as never, lookupTables: {}, collection: PLAYER as never }),
    readCard: async () =>
      ({ standard: "pnft", borrowable: true, address: CARD, name: "Shanks", owner: PLAYER }) as never,
    clock,
    signal: opts.signal,
  });

beforeEach(() => {
  hoisted.log.length = 0;
  hoisted.quotes.length = 0;
  hoisted.attest.mockReset();
  hoisted.attest.mockImplementation(async (input: { quote: { expiresAt: number } }) => {
    hoisted.log.push(`attest ${input.quote.expiresAt}`);
    return { ok: false, kind: "refused", reason: "paused", message: "STOP_AT_ATTEST" };
  });
  clock.sleep.mockClear();
  hoisted.depositError = undefined;
  offset = 0;
  nowMs = T0 * 1000;
  localStorage.clear();
});
afterEach(() => vi.unstubAllGlobals());

describe("the waits follow the Attestor's floor", () => {
  it("keeps the browser's floor equal to the Attestor's own", async () => {
    const { QUOTE_MIN_LIFETIME_SECS } = await import("@card-margin/service");
    expect(ATTESTOR_QUOTE_FLOOR_SECS).toBe(QUOTE_MIN_LIFETIME_SECS);
    expect(QUOTE_READY_SECS).toBe(ATTESTOR_QUOTE_FLOOR_SECS + 30);
  });
});

describe("a Quote this browser knows is nearly spent is waited out before the Deposit", () => {
  it("borrow, repay, borrow again 9.5 minutes later: the run waits until the old Quote has expired, then deposits", async () => {
    keepCustodyQuote(CARD, T0 + 44);
    hoisted.quotes.push(T0 + 46 + 600);
    const progress: WaitProgress[] = [];
    await run({ progress });
    const waitMs = (44 + FRESH_AFTER_SECS) * 1000;
    expect(hoisted.log).toEqual([`sleep ${waitMs}`, "deposit", `quote ${T0 + 646}`, `attest ${T0 + 646}`]);
    // the wait is on screen with the moment the fresh price is ready, then the Deposit is asked for as before
    expect(progress[0]).toEqual({ step: "secure", approving: false, freshPriceAt: (T0 + 46) * 1000 });
    // the countdown leaves the screen as soon as it is over, not when the wallet is asked (no "Ready in 0 s" meanwhile)
    expect(progress[1]).toEqual({ step: "secure", approving: false });
    expect(progress[2]).toEqual({ step: "secure", approving: true });
  });

  it("a kept Quote with enough left for the Deposit and the loan goes on at once", async () => {
    keepCustodyQuote(CARD, T0 + QUOTE_READY_SECS + DEPOSIT_ALLOWANCE_SECS);
    hoisted.quotes.push(T0 + QUOTE_READY_SECS + DEPOSIT_ALLOWANCE_SECS);
    await run();
    expect(hoisted.log[0]).toBe("deposit");
    expect(clock.sleep).not.toHaveBeenCalled();
  });

  it("a kept Quote one second short of that waits", async () => {
    keepCustodyQuote(CARD, T0 + QUOTE_READY_SECS + DEPOSIT_ALLOWANCE_SECS - 1);
    hoisted.quotes.push(T0 + 800);
    await run();
    expect(hoisted.log[0]).toMatch(/^sleep /);
    expect(hoisted.log[1]).toBe("deposit");
  });

  it("an expired kept Quote is forgotten and nothing waits", async () => {
    keepCustodyQuote(CARD, T0 - 5);
    hoisted.quotes.push(T0 + 600);
    await run();
    expect(clock.sleep).not.toHaveBeenCalled();
    expect(localStorage.getItem(custodyQuoteKey(CARD))).toBeNull();
  });

  it("Back during the wait stops the run: nothing is deposited", async () => {
    keepCustodyQuote(CARD, T0 + 30);
    const stop = new AbortController();
    stop.abort();
    const out = await run({ signal: stop.signal });
    expect(hoisted.log).not.toContain("deposit");
    expect(out).toMatchObject({ ok: false, deposited: false, stopped: true });
  });

  it("a run stopped before it reaches the Deposit deposits nothing, with or without a wait", async () => {
    const stop = new AbortController();
    stop.abort();
    hoisted.quotes.push(T0 + 600);
    const out = await run({ signal: stop.signal });
    expect(hoisted.log).toEqual([]);
    expect(out).toMatchObject({ ok: false, deposited: false, stopped: true });
  });
});

describe("a Quote handed back after the Deposit with under 90 s left is waited out", () => {
  it("the run waits until it expires, asks again and goes on with the fresh one", async () => {
    hoisted.quotes.push(T0 + 44, T0 + 46 + 600);
    const progress: WaitProgress[] = [];
    await run({ progress });
    expect(hoisted.log).toEqual([
      "deposit",
      `quote ${T0 + 44}`,
      `sleep ${(44 + FRESH_AFTER_SECS) * 1000}`,
      `quote ${T0 + 646}`,
      `attest ${T0 + 646}`,
    ]);
    expect(progress).toContainEqual({ step: "borrow", approving: false, freshPriceAt: (T0 + 46) * 1000 });
  });

  it("a Quote with exactly 90 s left goes on", async () => {
    hoisted.quotes.push(T0 + QUOTE_READY_SECS);
    await run();
    expect(hoisted.log).toEqual(["deposit", `quote ${T0 + 90}`, `attest ${T0 + 90}`]);
  });

  it("continuing a borrow whose Card is already in its Custody waits the same way", async () => {
    hoisted.quotes.push(T0 + 20, T0 + 620);
    await run({ resume: true });
    expect(hoisted.log).toEqual([
      `quote ${T0 + 20}`,
      `sleep ${(20 + FRESH_AFTER_SECS) * 1000}`,
      `quote ${T0 + 620}`,
      `attest ${T0 + 620}`,
    ]);
  });

  it("a Quote still handed back after its own expiry is asked for again a few seconds later, a bounded number of times", async () => {
    hoisted.quotes.push(T0 - 1, T0 - 1, T0 - 1, T0 - 1, T0 - 1, T0 - 1);
    const out = await run({ resume: true });
    const asked = hoisted.log.filter((l) => l.startsWith("quote")).length;
    expect(asked).toBeGreaterThan(1);
    expect(asked).toBeLessThanOrEqual(5);
    for (const l of hoisted.log.filter((x) => x.startsWith("sleep"))) {
      expect(Number(l.split(" ")[1])).toBeGreaterThanOrEqual(3000);
    }
    expect(out.ok).toBe(false);
  });

  it("every Quote the run is handed is kept for the next borrow of this Card", async () => {
    const quote = {
      price: "1",
      expiresAt: T0 + 600,
      quoteId: "9",
      destinationOwner: PLAYER,
      memo: "",
      ed25519Instruction: { programId: "x", data: "" },
    };
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(JSON.stringify({ quote }), { status: 200 })),
    );
    const actual = await vi.importActual<typeof import("../src/lib/draw")>("../src/lib/draw");
    await actual.requestCustodyQuote(CARD as never);
    expect(keptCustodyQuoteExpiry(CARD, T0)).toBe(T0 + 600);
  });
});

describe("a refusal for a spent Quote says when a fresh one is ready", () => {
  it("carries the moment the fresh price is ready, and a sentence that names Continue", async () => {
    hoisted.quotes.push(T0 + 120);
    hoisted.attest.mockImplementation(async () => {
      nowMs += 70_000; // a slow answer: the Quote went under the floor on the way
      return { ok: false, kind: "refused", reason: "quote-expired", message: "RAW" };
    });
    const out = (await run()) as Extract<BorrowOutcome, { ok: false }>;
    expect(out).toMatchObject({
      ok: false,
      deposited: true,
      freshPriceAt: (T0 + 120 + FRESH_AFTER_SECS) * 1000,
    });
    expect(out.message).toMatch(/Continue/);
    expect(out.message).not.toMatch(/Borrow again/);
  });
});

describe("only Back stops a run", () => {
  it("a wallet that declines the Deposit (an AbortError) is a decline, not Back: the wait shows it with its buttons", async () => {
    hoisted.depositError = new DOMException("The user rejected the request.", "AbortError");
    hoisted.quotes.push(T0 + 600);
    const out = await run();
    expect(out).toEqual({ ok: false, deposited: false, message: DECLINED });
  });

  it("the same error after Back has aborted the run is Back", async () => {
    const stop = new AbortController();
    keepCustodyQuote(CARD, T0 + 30);
    stop.abort();
    expect(await run({ signal: stop.signal })).toMatchObject({ stopped: true });
  });
});

describe("the server's clock, not this browser's, decides how long a Quote has left", () => {
  it("reads the offset from our own server's Date header, to the half second", () => {
    // sent at 10.000 s, answered at 10.400 s, by a server whose clock read 40 s (whole seconds) on the way
    expect(serverClockOffset("Thu, 01 Jan 1970 00:00:40 GMT", 10_000, 10_400)).toBe(40_500 - 10_200);
    expect(serverClockOffset(null, 0, 1)).toBeUndefined();
    expect(serverClockOffset("not a date", 0, 1)).toBeUndefined();
  });

  it("a browser 30 s behind waits before the Deposit for a kept Quote its own clock thinks has 130 s left", async () => {
    offset = 30_000;
    keepCustodyQuote(CARD, T0 + 30 + 100);
    hoisted.quotes.push(T0 + 900);
    await run();
    // the fresh price is ready 2 s after the old Quote ends on the server's clock, said in this browser's time
    expect(hoisted.log[0]).toBe(`sleep ${(100 + FRESH_AFTER_SECS) * 1000}`);
  });

  it("and after the Deposit for a Quote with 85 s left on the server's clock", async () => {
    offset = 30_000;
    hoisted.quotes.push(T0 + 30 + 85, T0 + 900);
    await run({ resume: true });
    expect(hoisted.log[1]).toBe(`sleep ${(85 + FRESH_AFTER_SECS) * 1000}`);
  });

  it("a browser 30 s ahead does not wait for a Quote with 100 s left on the server's clock", async () => {
    offset = -30_000;
    hoisted.quotes.push(T0 - 30 + 100);
    await run({ resume: true });
    expect(clock.sleep).not.toHaveBeenCalled();
  });
});

describe("the server is asked again after the wait before the Deposit", () => {
  it("borrowing paused during the wait stops the run before the Deposit", async () => {
    keepCustodyQuote(CARD, T0 + 30);
    let asked = 0;
    const ask = async () =>
      (++asked === 1 ? { refused: false } : { refused: true, reason: "paused", message: "RAW" }) as never;
    const out = await run({ ask });
    expect(asked).toBe(2);
    expect(hoisted.log).not.toContain("deposit");
    expect(out).toMatchObject({ ok: false, deposited: false });
  });

  it("with no wait it is asked once", async () => {
    let asked = 0;
    hoisted.quotes.push(T0 + 600);
    await run({
      ask: async () => {
        asked++;
        return { refused: false } as never;
      },
    });
    expect(asked).toBe(1);
  });
});

describe("the kept expiry and the real clock", () => {
  it("keeps the expiry per network", () => {
    expect(custodyQuoteKey(CARD)).toBe(`card-margin:custody-quote:${NETWORK}:${CARD}`);
  });

  it("a sleep stopped by Back rejects at once and its timer never fires; one that ends removes its listener", async () => {
    vi.useFakeTimers();
    try {
      const stop = new AbortController();
      const done = vi.fn();
      const slept = realClock.sleep(10_000, stop.signal).then(done, (e) => e);
      stop.abort();
      expect(await slept).toMatchObject({ name: "AbortError" });
      await vi.advanceTimersByTimeAsync(10_000);
      expect(done).not.toHaveBeenCalled();

      const kept = new AbortController();
      const removed = vi.spyOn(kept.signal, "removeEventListener");
      const ended = realClock.sleep(1_000, kept.signal);
      await vi.advanceTimersByTimeAsync(1_000);
      await expect(ended).resolves.toBeUndefined();
      expect(removed).toHaveBeenCalledWith("abort", expect.any(Function));
    } finally {
      vi.useRealTimers();
    }
  });
});
