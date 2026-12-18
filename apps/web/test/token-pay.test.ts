import { describe, expect, it, vi } from "vitest";
import { NotSent, TransactionExpired } from "../src/lib/chain";
import { ON_CHAIN_FAILURE, SendMaybeLanded } from "../src/lib/rpcRetry";
import {
  INITIAL_SHEET,
  SEAT_SWAP_FAILED,
  SEAT_SWAP_UNKNOWN,
  type SheetEvent,
  SWAP_FAILED,
  SWAP_UNKNOWN,
  sheetReduce,
  swapAndSeat,
  swapThenRip,
} from "../src/lib/tokenPay";
import { SwapRefused } from "../src/lib/tokenSwap";
import { APPROVAL_UNANSWERED, ApprovalUnanswered } from "../src/lib/wallet/wait";
import { ATTRIBUTION, type TokenVerdict, type VerdictsReport } from "../src/server/tokenVerdicts";

const swap = { transaction: new Uint8Array([1, 2, 3]), lastValidBlockHeight: 345_000_123n };
const SIGNED = new Uint8Array([9, 9, 9]);

function deps(send: () => Promise<string>, sign: () => Promise<Uint8Array> = async () => SIGNED) {
  return { sign: vi.fn(sign), send: vi.fn(send), rip: vi.fn(async () => undefined), onStep: vi.fn() };
}

describe("swapThenRip: the swap first, the Pack payment only after it lands", () => {
  it("rips once the swap has confirmed, sending what the wallet signed before its blockhash runs out", async () => {
    const d = deps(async () => "5wap");
    expect(await swapThenRip(swap, d)).toEqual({ kind: "swapped", signature: "5wap" });
    expect(d.send).toHaveBeenCalledWith(SIGNED, 345_000_123n);
    expect(d.rip).toHaveBeenCalledTimes(1);
    expect(d.onStep.mock.calls.map(([step]) => step)).toEqual(["approving", "confirming"]);
  });

  it.each([
    ["fails on chain", new Error(ON_CHAIN_FAILURE)],
    ["expires unsent", new TransactionExpired()],
    ["can't be sent", new NotSent(new Error("HTTP error (503)"))],
  ])("pays nothing when the swap %s: no Pack payment is asked for", async (_, error) => {
    const d = deps(async () => {
      throw error;
    });
    expect(await swapThenRip(swap, d)).toEqual({ kind: "failed", words: SWAP_FAILED });
    expect(d.rip).not.toHaveBeenCalled();
  });

  it("says it could not tell, and sends nothing, when the wallet never answers the swap", async () => {
    const d = deps(
      async () => "never",
      async () => {
        throw new ApprovalUnanswered();
      },
    );
    expect(await swapThenRip(swap, d)).toEqual({ kind: "unknown", words: APPROVAL_UNANSWERED });
    expect(d.send).not.toHaveBeenCalled();
    expect(d.rip).not.toHaveBeenCalled();
  });

  it("pays nothing and goes back to the quote when the Player declines the swap", async () => {
    const d = deps(
      async () => "never",
      async () => {
        throw Object.assign(new Error("User rejected the request."), { code: 4001 });
      },
    );
    expect(await swapThenRip(swap, d)).toEqual({ kind: "declined" });
    expect(d.send).not.toHaveBeenCalled();
    expect(d.rip).not.toHaveBeenCalled();
  });

  it.each([
    ["its answer was lost", new SendMaybeLanded(new TypeError("Failed to fetch"))],
    ["the RPC turned it away", new Error("HTTP error (429)")],
  ])("never pays for the Pack when the swap may have landed (%s)", async (_, error) => {
    const d = deps(async () => {
      throw error;
    });
    expect(await swapThenRip(swap, d)).toEqual({ kind: "unknown", words: SWAP_UNKNOWN });
    expect(d.rip).not.toHaveBeenCalled();
  });

  it("pays nothing when the wallet fails before signing", async () => {
    const d = deps(
      async () => "never",
      async () => {
        throw new Error("wallet crashed");
      },
    );
    expect(await swapThenRip(swap, d)).toEqual({ kind: "failed", words: SWAP_FAILED });
    expect(d.send).not.toHaveBeenCalled();
    expect(d.rip).not.toHaveBeenCalled();
  });
});

describe("swapAndSeat: a member's seat, the swap and join_split in one approval", () => {
  const built = { bytes: new Uint8Array([4, 5, 6]), lastValidBlockHeight: 777n };
  type SeatDeps = Parameters<typeof swapAndSeat>[0];
  const seat = (over: Partial<SeatDeps> = {}) => ({
    prepare: vi.fn<SeatDeps["prepare"]>(async () => built),
    sign: vi.fn<SeatDeps["sign"]>(async () => SIGNED),
    send: vi.fn<SeatDeps["send"]>(async () => "5eat"),
    onStep: vi.fn<NonNullable<SeatDeps["onStep"]>>(),
    ...over,
  });

  it("builds, asks the wallet once and sends what it signed", async () => {
    const d = seat();
    expect(await swapAndSeat(d)).toEqual({ kind: "swapped", signature: "5eat" });
    expect(d.sign).toHaveBeenCalledTimes(1);
    expect(d.sign).toHaveBeenCalledWith(built.bytes);
    expect(d.send).toHaveBeenCalledWith(SIGNED, 777n);
    expect(d.onStep).toHaveBeenNthCalledWith(1, "preparing");
    expect(d.onStep).toHaveBeenNthCalledWith(2, "approving");
    expect(d.onStep).toHaveBeenNthCalledWith(3, "confirming");
  });

  it("says why when no route can be built beside the seat, and asks nothing of the wallet", async () => {
    const d = seat({
      prepare: vi.fn(async () => {
        throw new SwapRefused("Its swap is too large to send with the seat. Pick another token.");
      }),
    });
    expect(await swapAndSeat(d)).toEqual({
      kind: "failed",
      words: "Its swap is too large to send with the seat. Pick another token.",
    });
    expect(d.sign).not.toHaveBeenCalled();
  });

  it("goes back to the quote when the Player declines", async () => {
    const d = seat({
      sign: vi.fn(async () => {
        throw Object.assign(new Error("User rejected the request."), { code: 4001 });
      }),
    });
    expect(await swapAndSeat(d)).toEqual({ kind: "declined" });
    expect(d.send).not.toHaveBeenCalled();
  });

  it("pays nothing when it fails on chain: the swap and the seat fail together", async () => {
    const d = seat({
      send: vi.fn(async () => {
        throw new Error(ON_CHAIN_FAILURE);
      }),
    });
    expect(await swapAndSeat(d)).toEqual({ kind: "failed", words: SEAT_SWAP_FAILED });
  });

  it("says it can't tell yet when the seat may have landed", async () => {
    const d = seat({
      send: vi.fn(async () => {
        throw new SendMaybeLanded(new TypeError("Failed to fetch"));
      }),
    });
    expect(await swapAndSeat(d)).toEqual({ kind: "unknown", words: SEAT_SWAP_UNKNOWN });
  });
});

describe("the sheet's states", () => {
  const token = (mint: string, verdict: TokenVerdict["verdict"]): TokenVerdict => ({
    mint,
    symbol: mint.toUpperCase(),
    amount: "1000000000",
    decimals: 9,
    valueUsd: 40,
    value: "$40.00",
    verdict,
    reason: "Worth $40.00.",
    ...(verdict === "cant-pay" ? {} : { spend: "300000000", cost: "$12.20" }),
  });
  const report: VerdictsReport = {
    wallet: "6YydC5XUZ4iNwYUmQBZ8nZBUvxNkJ5hRHDLQ4LDoSXdA",
    due: "25000000",
    usdcHeld: "12800000",
    short: "12200000",
    gap: "$12.20",
    dueLocal: "$25.00",
    heldLocal: "$12.80",
    currency: "usd",
    tokens: [token("sol", "can-pay"), token("thin", "thin-market"), token("xora", "cant-pay")],
    notListed: 0,
    incomplete: false,
    attribution: ATTRIBUTION,
  };
  const quote = {
    mode: "ExactOut",
    spendMax: 170_568_341n,
    receiveMin: 12_200_000n,
    impact: 0,
    raw: {},
  } as const;
  const run = (...events: SheetEvent[]) => events.reduce(sheetReduce, INITIAL_SHEET);
  const listed = run({ type: "loaded", report });

  it.each([
    [" $$BRS ", "BRS"],
    ["<bad>", "this token"],
    ["B\u202eRS", "this token"],
    ["$", "this token"],
  ])("uses a plain ticker for an absent page token (%s)", (pageToken, ticker) => {
    expect(run({ type: "loaded", report: { ...report, tokens: [] }, pageToken })).toEqual({
      step: "no-funds",
      ticker,
      due: 25000000n,
      held: 12800000n,
    });
  });

  it("opens on the wallet's tokens once their verdicts are read, or says why they can't be", () => {
    expect(INITIAL_SHEET).toEqual({ step: "loading" });
    expect(listed).toEqual({ step: "list", report });
    expect(run({ type: "unreadable", words: "Token prices can't be read right now." })).toEqual({
      step: "error",
      words: "Token prices can't be read right now.",
    });
  });

  it("quotes a token that can pay or whose market is thin, and never one that can't pay", () => {
    expect(sheetReduce(listed, { type: "pick", mint: "sol" })).toMatchObject({
      step: "quoting",
      token: { mint: "sol" },
    });
    expect(sheetReduce(listed, { type: "pick", mint: "thin" })).toMatchObject({ step: "quoting" });
    expect(sheetReduce(listed, { type: "pick", mint: "xora" })).toBe(listed);
  });

  it("keeps a quote's one approval through the press, a decline and a moved price", () => {
    const quoted = run(
      { type: "loaded", report },
      { type: "pick", mint: "sol" },
      { type: "quoted", mint: "sol", quote, single: true },
    );
    expect(quoted).toMatchObject({ step: "quote", single: true });
    const approving = sheetReduce(quoted, { type: "step", step: "approving" });
    expect(approving).toMatchObject({ step: "swapping", single: true });
    expect(sheetReduce(approving, { type: "outcome", outcome: { kind: "declined" } })).toMatchObject({
      step: "quote",
      single: true,
    });
    const token = report.tokens.find((t) => t.mint === "sol");
    if (!token) throw new Error("the report lists SOL");
    expect(sheetReduce(approving, { type: "requoted", report, token, quote, single: true })).toMatchObject({
      step: "quote",
      moved: true,
      single: true,
    });
    const two = run(
      { type: "loaded", report },
      { type: "pick", mint: "sol" },
      { type: "quoted", mint: "sol", quote },
    );
    expect(two).toMatchObject({ step: "quote" });
    expect((two as { single?: boolean }).single).toBeUndefined();
  });

  it("shows the quote for the token picked, and ignores an answer for one picked before", () => {
    const quoting = sheetReduce(listed, { type: "pick", mint: "thin" });
    expect(sheetReduce(quoting, { type: "quoted", mint: "sol", quote })).toBe(quoting);
    expect(sheetReduce(quoting, { type: "quoted", mint: "thin", quote })).toMatchObject({
      step: "quote",
      token: { mint: "thin" },
      quote,
    });
  });

  it("goes back to the list, with the reason beside the token, when no swap is offered", () => {
    const quoting = sheetReduce(listed, { type: "pick", mint: "sol" });
    expect(sheetReduce(quoting, { type: "refused", mint: "sol", words: "No swap route." })).toEqual({
      step: "list",
      report,
      refused: { mint: "sol", words: "No swap route." },
    });
  });

  it("follows the swap through its approval and confirmation, then ends in the rip", () => {
    const quoted = run(
      { type: "loaded", report },
      { type: "pick", mint: "sol" },
      { type: "quoted", mint: "sol", quote },
    );
    const approving = sheetReduce(quoted, { type: "step", step: "approving" });
    expect(approving).toMatchObject({ step: "swapping", phase: "approving", quote });
    expect(sheetReduce(approving, { type: "step", step: "confirming" })).toMatchObject({
      phase: "confirming",
    });
    expect(
      sheetReduce(approving, { type: "outcome", outcome: { kind: "swapped", signature: "5wap" } }),
    ).toEqual({
      step: "done",
    });
  });

  it("prepares the swap before asking the wallet, and a swap that can't be built pays nothing", () => {
    const quoted = run(
      { type: "loaded", report },
      { type: "pick", mint: "sol" },
      { type: "quoted", mint: "sol", quote },
    );
    const preparing = sheetReduce(quoted, { type: "step", step: "preparing" });
    expect(preparing).toMatchObject({ step: "swapping", phase: "preparing" });
    expect(sheetReduce(preparing, { type: "back" })).toBe(preparing);
    expect(
      sheetReduce(preparing, { type: "outcome", outcome: { kind: "failed", words: SWAP_FAILED } }),
    ).toMatchObject({ step: "failed", words: SWAP_FAILED });
  });

  it("returns to the quote when the Player declines, saying nothing was paid", () => {
    const approving = run(
      { type: "loaded", report },
      { type: "pick", mint: "sol" },
      { type: "quoted", mint: "sol", quote },
      { type: "step", step: "approving" },
    );
    expect(sheetReduce(approving, { type: "outcome", outcome: { kind: "declined" } })).toMatchObject({
      step: "quote",
      note: "You declined in your wallet. Nothing was paid.",
    });
  });

  it("says a failed swap paid nothing and offers the list again; a swap that may have landed offers nothing", () => {
    const confirming = run(
      { type: "loaded", report },
      { type: "pick", mint: "sol" },
      { type: "quoted", mint: "sol", quote },
      { type: "step", step: "confirming" },
    );
    const failed = sheetReduce(confirming, {
      type: "outcome",
      outcome: { kind: "failed", words: SWAP_FAILED },
    });
    expect(failed).toMatchObject({ step: "failed", words: SWAP_FAILED });
    expect(sheetReduce(failed, { type: "back" })).toEqual({ step: "list", report });
    expect(
      sheetReduce(confirming, { type: "outcome", outcome: { kind: "unknown", words: SWAP_UNKNOWN } }),
    ).toEqual({ step: "unknown", words: SWAP_UNKNOWN });
  });

  it("starts again from the wallet's tokens each time it opens, but not under a swap in flight", () => {
    const failed = run(
      { type: "loaded", report },
      { type: "pick", mint: "sol" },
      { type: "quoted", mint: "sol", quote },
      { type: "step", step: "confirming" },
      { type: "outcome", outcome: { kind: "failed", words: SWAP_FAILED } },
    );
    expect(sheetReduce(failed, { type: "open" })).toEqual({ step: "loading" });
    const confirming = run(
      { type: "loaded", report },
      { type: "pick", mint: "sol" },
      { type: "quoted", mint: "sol", quote },
      { type: "step", step: "confirming" },
    );
    expect(sheetReduce(confirming, { type: "open" })).toBe(confirming);
  });

  it("can't leave a swap the wallet is signing or the network is confirming", () => {
    const approving = run(
      { type: "loaded", report },
      { type: "pick", mint: "sol" },
      { type: "quoted", mint: "sol", quote },
      { type: "step", step: "approving" },
    );
    expect(sheetReduce(approving, { type: "back" })).toBe(approving);
    expect(sheetReduce(approving, { type: "pick", mint: "thin" })).toBe(approving);
  });
});
