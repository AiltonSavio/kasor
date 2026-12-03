// @vitest-environment happy-dom
// Ticket 60 (Seeker, 2026-11-29 17:31): Collector Crypt keeps one Quote per Custody and Card for 10 minutes and hands the same
// one back, and the Attestor refuses a Quote with under 60 s left. A second borrow of the same Card in that Quote's last
// minute was refused after the Card had been deposited. Collector Crypt answers 403 NOT_OWNER for a Custody that does not
// hold the Card yet, so the Quote cannot be asked for before the Deposit: the run waits out a Quote it knows is nearly spent
// before the Deposit, and any Quote it is handed after it that is nearly spent, then goes on with a fresh one.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { BorrowState } from "../src/lib/borrowSession/session";
import { openBorrowSession } from "../src/lib/borrowSession/session";
import type { CustodyQuote } from "../src/lib/cc";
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
import { ANA, borrow, CARD, fakePorts, fakeWallet, flush, manualClock, until } from "./helpers/borrow-ports";

const PLAYER = ANA;
const T0 = 1_800_000_000;

/**
 * A Borrow session over fake ports where Collector Crypt hands back the queued Quotes, the Attestor stops every run at
 * its door, and the clock moves by itself when a run sleeps. `steps()` is what the run did that this file cares about.
 */
function world(opts: { resume?: boolean; offsetMs?: number; quotes?: number[] } = {}) {
  const f = fakePorts(
    opts.resume ? { loan: { state: "deposited", player: ANA, loanNumber: 7n } as never } : {},
  );
  let nowMs = T0 * 1000;
  const quotes = [...(opts.quotes ?? [])];
  const sleeps: number[] = [];
  f.ports.clock = {
    now: () => nowMs,
    offsetMs: () => opts.offsetMs ?? 0,
    sleep: async (ms, signal) => {
      if (signal?.aborted) throw new DOMException("stopped", "AbortError");
      f.log.push(`sleep ${ms}`);
      sleeps.push(ms);
      nowMs += ms;
    },
  };
  f.ports.custody.keptExpiry = keptCustodyQuoteExpiry;
  f.ports.custody.quote = async () => {
    const expiresAt = quotes.shift();
    if (expiresAt === undefined) throw new Error("NO_MORE_QUOTES");
    f.log.push(`quote ${expiresAt}`);
    return quote(expiresAt);
  };
  f.ports.attestor.attest = async (ask) => {
    f.log.push(`attest ${ask.quote.expiresAt}`);
    return { ok: false, kind: "refused", reason: "paused", message: "STOP_AT_ATTEST" } as never;
  };
  const session = openBorrowSession(CARD, f.ports, fakeWallet().wallet);
  const states: BorrowState[] = [];
  session.watch(() => states.push(session.state));
  const running = () => states.filter((s) => s.at === "running");
  const steps = () => f.log.filter((l) => /^(sleep|quote|attest|deposit)/.test(l));
  const start = async () => {
    await until(session, (s) => s.at === "idle");
    session.act(borrow());
  };
  /** One whole run: it ends stopped, at the Attestor's door. */
  const runToTheDoor = async () => {
    await start();
    return until(session, (s) => s.at === "stopped");
  };
  return { f, session, states, running, steps, sleeps, quotes, start, runToTheDoor };
}

const quote = (expiresAt: number): CustodyQuote => ({
  price: "100000000",
  expiresAt,
  quoteId: "1",
  destinationOwner: "x",
  memo: "",
  ed25519Instruction: { programId: "x", data: "" },
});

/** A clock that moves only when the test says so, on the browser's own time. */
const manualAtT0 = (offsetMs = 0) => ({ ...manualClock(T0 * 1000), offsetMs: () => offsetMs });

beforeEach(() => {
  localStorage.clear();
});
afterEach(() => vi.unstubAllGlobals());

describe("the waits follow the Attestor's floor", () => {
  it("keeps the browser's floor equal to the Attestor's own", async () => {
    const { QUOTE_MIN_LIFETIME_SECS } = await import("@kasor/service");
    expect(ATTESTOR_QUOTE_FLOOR_SECS).toBe(QUOTE_MIN_LIFETIME_SECS);
    expect(QUOTE_READY_SECS).toBe(ATTESTOR_QUOTE_FLOOR_SECS + 30);
  });
});

describe("a Quote this browser knows is nearly spent is waited out before the Deposit", () => {
  it("borrow, repay, borrow again 9.5 minutes later: the run waits until the old Quote has expired, then deposits", async () => {
    keepCustodyQuote(CARD, T0 + 44);
    const w = world({ quotes: [T0 + 46 + 600] });
    await w.runToTheDoor();
    const waitMs = (44 + FRESH_AFTER_SECS) * 1000;
    expect(w.steps()).toEqual([`sleep ${waitMs}`, "deposit", `quote ${T0 + 646}`, `attest ${T0 + 646}`]);
    const [first, second, third] = w.running().filter((s) => s.at === "running" && s.step === "secure");
    expect(first).toMatchObject({ wallet: false });
    expect(second).toMatchObject({ step: "secure", wallet: false, freshPriceAt: (T0 + 46) * 1000 });
    expect(third).toMatchObject({ step: "secure", wallet: false });
    expect(third).not.toHaveProperty("freshPriceAt");
    expect(w.running().find((s) => s.at === "running" && s.wallet)).toMatchObject({ step: "secure" });
  });

  it("a kept Quote with enough left for the Deposit and the loan goes on at once", async () => {
    keepCustodyQuote(CARD, T0 + QUOTE_READY_SECS + DEPOSIT_ALLOWANCE_SECS);
    const w = world({ quotes: [T0 + QUOTE_READY_SECS + DEPOSIT_ALLOWANCE_SECS] });
    await w.runToTheDoor();
    expect(w.steps()[0]).toBe("deposit");
    expect(w.sleeps).toEqual([]);
  });

  it("a kept Quote one second short of that waits", async () => {
    keepCustodyQuote(CARD, T0 + QUOTE_READY_SECS + DEPOSIT_ALLOWANCE_SECS - 1);
    const w = world({ quotes: [T0 + 800] });
    await w.runToTheDoor();
    expect(w.steps()[0]).toMatch(/^sleep /);
    expect(w.steps()[1]).toBe("deposit");
  });

  it("an expired kept Quote is forgotten and nothing waits", async () => {
    keepCustodyQuote(CARD, T0 - 5);
    const w = world({ quotes: [T0 + 600] });
    await w.runToTheDoor();
    expect(w.sleeps).toEqual([]);
    expect(localStorage.getItem(custodyQuoteKey(CARD))).toBeNull();
  });

  it("Back during the wait stops the run: nothing is deposited", async () => {
    keepCustodyQuote(CARD, T0 + 30);
    const w = world();
    const clock = manualAtT0();
    w.f.ports.clock = clock;
    await w.start();
    await until(w.session, () => clock.sleeping() === 1);
    w.session.act("leave");
    // Back while the fresh price is awaited leaves the Player on the Card, as the screen always did.
    expect(w.session.state).toEqual({ at: "gone", to: { to: "card" }, deposited: false });
    await clock.advance(600_000);
    expect(w.f.log).not.toContain("deposit");
    expect(w.session.state.at).toBe("gone");
  });

  it("a run stopped before it reaches the Deposit deposits nothing, with or without a wait", async () => {
    const w = world({ quotes: [T0 + 600] });
    await w.start();
    w.session.act("leave");
    await flush();
    expect(w.steps()).toEqual([]);
    expect(w.session.state).toEqual({ at: "gone", to: { to: "ticket" }, deposited: false });
  });
});

describe("a Quote handed back after the Deposit with under 90 s left is waited out", () => {
  it("the run waits until it expires, asks again and goes on with the fresh one", async () => {
    const w = world({ quotes: [T0 + 44, T0 + 46 + 600] });
    await w.runToTheDoor();
    expect(w.steps()).toEqual([
      "deposit",
      `quote ${T0 + 44}`,
      `sleep ${(44 + FRESH_AFTER_SECS) * 1000}`,
      `quote ${T0 + 646}`,
      `attest ${T0 + 646}`,
    ]);
    expect(w.running()).toContainEqual(
      expect.objectContaining({ step: "borrow", wallet: false, freshPriceAt: (T0 + 46) * 1000 }),
    );
  });

  it("a Quote with exactly 90 s left goes on", async () => {
    const w = world({ quotes: [T0 + QUOTE_READY_SECS] });
    await w.runToTheDoor();
    expect(w.steps()).toEqual(["deposit", `quote ${T0 + 90}`, `attest ${T0 + 90}`]);
  });

  it("continuing a borrow whose Card is already in its Custody waits the same way", async () => {
    const w = world({ resume: true, quotes: [T0 + 20, T0 + 620] });
    await w.runToTheDoor();
    expect(w.steps()).toEqual([
      `quote ${T0 + 20}`,
      `sleep ${(20 + FRESH_AFTER_SECS) * 1000}`,
      `quote ${T0 + 620}`,
      `attest ${T0 + 620}`,
    ]);
  });

  it("a Quote still handed back after its own expiry is asked for again a few seconds later, a bounded number of times", async () => {
    const w = world({ resume: true, quotes: [T0 - 1, T0 - 1, T0 - 1, T0 - 1, T0 - 1, T0 - 1] });
    const out = await w.runToTheDoor();
    const asked = w.f.log.filter((l) => l.startsWith("quote")).length;
    expect(asked).toBeGreaterThan(1);
    expect(asked).toBeLessThanOrEqual(5);
    for (const ms of w.sleeps) expect(ms).toBeGreaterThanOrEqual(3000);
    expect(out.at).toBe("stopped");
  });

  it("every Quote the run is handed is kept for the next borrow of this Card", async () => {
    const handed = {
      price: "1",
      expiresAt: T0 + 600,
      quoteId: "9",
      destinationOwner: PLAYER,
      memo: "",
      ed25519Instruction: { programId: "x", data: "" },
    };
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(JSON.stringify({ quote: handed }), { status: 200 })),
    );
    const { requestCustodyQuote } = await import("../src/lib/draw");
    await requestCustodyQuote(CARD as never);
    expect(keptCustodyQuoteExpiry(CARD, T0)).toBe(T0 + 600);
  });
});

describe("a refusal for a spent Quote says when a fresh one is ready", () => {
  it("carries the moment the fresh price is ready, and a sentence that names Continue", async () => {
    const w = world({ quotes: [T0 + 120] });
    const clock = manualAtT0();
    w.f.ports.clock = clock;
    w.f.ports.attestor.attest = async () => {
      await clock.advance(70_000);
      return { ok: false, kind: "refused", reason: "quote-expired", message: "RAW" };
    };
    const out = await w.runToTheDoor();
    expect(out).toMatchObject({
      at: "stopped",
      why: "price-spent",
      borrowed: false,
      freshPriceAt: (T0 + 120 + FRESH_AFTER_SECS) * 1000,
    });
    expect(w.f.log).toContain("deposit");
    expect(out.at === "stopped" && out.message).toMatch(/Continue/);
    expect(out.at === "stopped" && out.message).not.toMatch(/Borrow again/);
    w.session.close();
  });
});

describe("only Back stops a run", () => {
  it("a wallet that declines the Deposit (an AbortError) is a decline, not Back: the wait shows it with its buttons", async () => {
    const w = world({ quotes: [T0 + 600] });
    w.f.ports.chain.deposit = async () => {
      throw new DOMException("The user rejected the request.", "AbortError");
    };
    const out = await w.runToTheDoor();
    expect(out).toMatchObject({
      at: "stopped",
      borrowed: false,
      why: "failed",
      message: DECLINED,
      again: false,
    });
  });

  it("the same error after Back has aborted the run is Back", async () => {
    const w = world();
    let decline: (e: unknown) => void = () => {};
    w.f.ports.chain.deposit = () => new Promise((_, reject) => (decline = reject));
    await w.start();
    await until(w.session, () => w.f.log.includes("read loan") && w.session.state.at === "running");
    await flush();
    w.session.act("leave");
    decline(new DOMException("The user rejected the request.", "AbortError"));
    await flush();
    expect(w.session.state).toEqual({ at: "gone", to: { to: "ticket" }, deposited: false });
  });
});

describe("the server's clock, not this browser's, decides how long a Quote has left", () => {
  it("reads the offset from our own server's Date header, to the half second", () => {
    expect(serverClockOffset("Thu, 01 Jan 1970 00:00:40 GMT", 10_000, 10_400)).toBe(40_500 - 10_200);
    expect(serverClockOffset(null, 0, 1)).toBeUndefined();
    expect(serverClockOffset("not a date", 0, 1)).toBeUndefined();
  });

  it("a browser 30 s behind waits before the Deposit for a kept Quote its own clock thinks has 130 s left", async () => {
    keepCustodyQuote(CARD, T0 + 30 + 100);
    const w = world({ offsetMs: 30_000, quotes: [T0 + 900] });
    await w.runToTheDoor();
    expect(w.steps()[0]).toBe(`sleep ${(100 + FRESH_AFTER_SECS) * 1000}`);
  });

  it("and after the Deposit for a Quote with 85 s left on the server's clock", async () => {
    const w = world({ resume: true, offsetMs: 30_000, quotes: [T0 + 30 + 85, T0 + 900] });
    await w.runToTheDoor();
    expect(w.steps()[1]).toBe(`sleep ${(85 + FRESH_AFTER_SECS) * 1000}`);
  });

  it("a browser 30 s ahead does not wait for a Quote with 100 s left on the server's clock", async () => {
    const w = world({ resume: true, offsetMs: -30_000, quotes: [T0 - 30 + 100] });
    await w.runToTheDoor();
    expect(w.sleeps).toEqual([]);
  });
});

describe("the server is asked again after the wait before the Deposit", () => {
  it("borrowing paused during the wait stops the run before the Deposit", async () => {
    keepCustodyQuote(CARD, T0 + 30);
    const w = world();
    let asked = 0;
    w.f.ports.attestor.preflight = async () =>
      ++asked === 1 ? { refused: false } : { refused: true, reason: "paused", message: "RAW" };
    const out = await w.runToTheDoor();
    expect(asked).toBe(2);
    expect(w.f.log).not.toContain("deposit");
    expect(out).toMatchObject({ at: "stopped", borrowed: false, again: false });
  });

  it("with no wait it is asked once", async () => {
    const w = world({ quotes: [T0 + 600] });
    let asked = 0;
    w.f.ports.attestor.preflight = async () => {
      asked++;
      return { refused: false };
    };
    await w.runToTheDoor();
    expect(asked).toBe(1);
  });
});

describe("the kept expiry and the real clock", () => {
  it("keeps the expiry per network", () => {
    expect(custodyQuoteKey(CARD)).toBe(`kasor:custody-quote:${NETWORK}:${CARD}`);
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
