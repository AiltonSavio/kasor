// QA on 2026-11-27 (main 9964251): public devnet answered HTTP 429 for stretches. A Player read "HTTP error (429):" on
// Repay, a borrow stopped after the Card went into its Custody and the screen fell back to Keep, Sell and Borrow, an open
// Loan lost its exits, a failed Config read gave a 72-hour Loan that hid every devnet market, and a balance read after the
// starter drip left $0 up with another drip on offer.
import { SOLANA_ERROR__RPC__TRANSPORT_HTTP_ERROR, SolanaError } from "@solana/kit";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LoanUnread, loanReadRetryMs } from "../src/components/LoanView";
import { fundingActionFor } from "../src/components/useFunds";
import { canContinueAfter } from "../src/lib/borrowRun";
import { readLimits, solBalance } from "../src/lib/chain";
import { describeError } from "../src/lib/flow";
import { NETWORK_BUSY, withRetries } from "../src/lib/rpcRetry";
import { waitActions } from "../src/lib/wait";

const httpError = (statusCode: number) =>
  new SolanaError(SOLANA_ERROR__RPC__TRANSPORT_HTTP_ERROR, {
    headers: new Headers(),
    message: `HTTP error (${statusCode}): Too Many Requests`,
    statusCode,
  });

const rpcAnswer = (result: unknown) =>
  new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, result }), {
    status: 200,
    headers: { "content-type": "application/json" },
  });
const tooMany = () => new Response("Too many requests", { status: 429 });

afterEach(() => vi.unstubAllGlobals());

describe("the Player never reads the RPC's own error", () => {
  it("a 429 reads as a sentence with a way on", () => {
    const words = describeError(httpError(429));
    expect(words).toBe(NETWORK_BUSY);
    expect(words).not.toMatch(/HTTP|429/);
  });

  it("so does a gateway error", () => {
    expect(describeError(httpError(503))).toBe(NETWORK_BUSY);
  });
});

describe("the browser's RPC asks again when it is turned away", () => {
  it("a read answered 429 once is asked again and lands", async () => {
    const fetchFn = vi
      .fn()
      .mockResolvedValueOnce(tooMany())
      .mockResolvedValue(rpcAnswer({ context: { slot: 1 }, value: 7 }));
    vi.stubGlobal("fetch", fetchFn);
    await expect(solBalance("11111111111111111111111111111111" as never)).resolves.toBe(7n);
    expect(fetchFn).toHaveBeenCalledTimes(2);
  });
});

describe("the Loan's limits come from the chain or not at all", () => {
  it("a Config that cannot be read throws instead of standing in the spec's 72-hour table", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("bad gateway", { status: 500 })),
    );
    await expect(readLimits()).rejects.toThrow();
  });
});

describe("reads are asked again before they fail", () => {
  it("retries a read that throws, then gives its answer", async () => {
    const read = vi.fn().mockRejectedValueOnce(httpError(429)).mockResolvedValue("ok");
    await expect(withRetries(read, [1, 1], async () => undefined)).resolves.toBe("ok");
    expect(read).toHaveBeenCalledTimes(2);
  });

  it("throws the last error when every attempt fails", async () => {
    const read = vi.fn().mockRejectedValue(httpError(429));
    await expect(withRetries(read, [1, 1], async () => undefined)).rejects.toThrow(/429/);
    expect(read).toHaveBeenCalledTimes(3);
  });
});

describe("a borrow that stopped after the Deposit goes on in place", () => {
  const stopped = { ok: false, deposited: true, message: NETWORK_BUSY } as const;

  it("can be continued when the Card is in its Custody and nothing refused it", () => {
    expect(canContinueAfter(stopped)).toBe(true);
    expect(canContinueAfter({ ...stopped, cannotBorrow: true })).toBe(false);
    expect(canContinueAfter({ ...stopped, deposited: false })).toBe(false);
    expect(canContinueAfter({ ok: true })).toBe(false);
  });

  it("the wait offers Continue, not only Back", () => {
    const failed = { phase: "failed", step: "borrow", borrowed: false, message: NETWORK_BUSY } as const;
    expect(waitActions(failed, { betRetry: false, canContinue: true })).toEqual(["continue", "back"]);
    expect(waitActions(failed, { betRetry: false, canContinue: false })).toEqual(["back"]);
  });

  it("after the Loan paid out the wait still offers the Loan's exits", () => {
    const failed = { phase: "failed", step: "place", borrowed: true, message: "x" } as const;
    expect(waitActions(failed, { betRetry: false, canContinue: false })).toEqual([
      "repay",
      "give-up",
      "not-now",
    ]);
    expect(waitActions(failed, { betRetry: true, canContinue: false })).toEqual([
      "retry-bet",
      "repay",
      "not-now",
    ]);
  });
});

describe("an open Loan whose read failed keeps its exits", () => {
  const buttons = (html: string) =>
    [...html.matchAll(/<button[^>]*>(.*?)<\/button>/g)].map((m) => m[1]?.replace(/<[^>]+>/g, "").trim());
  const noop = () => undefined;

  it("offers Repay, Give up the Card and Try again", () => {
    const html = renderToStaticMarkup(<LoanUnread canAct onRetry={noop} onRepay={noop} onGiveUp={noop} />);
    expect(buttons(html)).toEqual(["Repay with USDC", "Sell Card to repay", "Try again"]);
  });

  it("reads again soon, then every 15 seconds", () => {
    expect([0, 1, 2, 3, 10].map(loanReadRetryMs)).toEqual([2000, 4000, 8000, 15_000, 15_000]);
  });
});

describe("funds are never offered on a balance that is not known", () => {
  it("offers nothing while the SOL is unread", () => {
    expect(fundingActionFor(false, undefined)).toBeUndefined();
  });

  it("offers starter funds to a wallet without SOL and devnet USDC otherwise, never on mainnet", () => {
    expect(fundingActionFor(false, 0n)).toBe("starter");
    expect(fundingActionFor(false, 20_000_000n)).toBe("faucet");
    expect(fundingActionFor(true, 0n)).toBeUndefined();
  });
});
