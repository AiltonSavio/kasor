import { plain } from "@/app/token-pack/preview/validation";
import type { TokenVerdict, VerdictsReport } from "@/server/tokenVerdicts";
import { definitelyNotLanded, NotSent } from "./chain";
import { phoneWalletFailureWords, walletDeclined } from "./rpcRetry";
import { type SwapQuote, SwapRefused } from "./tokenSwap";
import { cashtag } from "./tokenTicker";
import { ApprovalUnanswered } from "./wallet/wait";

export const SWAP_FAILED =
  "The swap did not go through. Nothing was paid and your tokens are still in your wallet.";
export const SWAP_UNKNOWN =
  "We could not confirm the swap yet. No pack was bought. Check your USDC before trying again.";

export const PACK_NOT_PAID =
  "The payment did not go through. Nothing was paid and your tokens are still in your wallet.";
export const ROUTE_CHANGED = "Its swap no longer fits one approval. Pick it again.";

export const SWAP_SLOW = "The swap could not be prepared in time. Nothing was paid. Try again.";

/**
 * How long the sheet waits on its own steps before the buyer may leave: the reads and the quote before her wallet is
 * asked, and the swap's confirmation, which is past the life of its blockhash.
 */
export const SHEET_WAIT = { preparingMs: 30_000, confirmingMs: 120_000 };

export const SEAT_OPEN_UNKNOWN =
  "We could not confirm the swap yet. No split was opened. Check your USDC before trying again.";
export const SEAT_SWAP_FAILED =
  "The swap and the seat did not go through. Nothing was paid and your tokens are still in your wallet.";
export const SEAT_SWAP_UNKNOWN =
  "We could not confirm your seat yet. Check the split and your tokens before trying again.";

export type SwapOutcome =
  | { kind: "swapped"; signature: string }
  | { kind: "declined" }
  | { kind: "failed"; words: string }
  | { kind: "unknown"; words: string };

type SwapSend = {
  sign: (transaction: Uint8Array) => Promise<Uint8Array>;
  send: (signed: Uint8Array, lastValidBlockHeight: bigint) => Promise<string>;
  onStep?: (step: "approving" | "confirming") => void;
  /** What to say when the swap may have landed: nothing after it is paid. */
  unknown?: string;
};

export async function swapThenRip(
  swap: { transaction: Uint8Array; lastValidBlockHeight: bigint },
  deps: SwapSend & { rip: () => Promise<unknown> },
): Promise<SwapOutcome> {
  const outcome = await sendSwap(swap, deps);
  if (outcome.kind === "swapped") await deps.rip();
  return outcome;
}

/** Signs and sends one swap, and says how it ended: swapped, declined, failed (nothing moved) or unknown. */
export async function sendSwap(
  swap: { transaction: Uint8Array; lastValidBlockHeight: bigint },
  deps: SwapSend,
): Promise<SwapOutcome> {
  deps.onStep?.("approving");
  let signed: Uint8Array;
  try {
    signed = await deps.sign(swap.transaction);
  } catch (error) {
    if (walletDeclined(error)) return { kind: "declined" };
    // Nothing was sent, but only her wallet can say what it did with the request: a state she leaves, not a retry.
    if (error instanceof ApprovalUnanswered) return { kind: "unknown", words: error.message };
    if (error instanceof SwapRefused) return { kind: "failed", words: error.message };
    return { kind: "failed", words: phoneWalletFailureWords(error) ?? SWAP_FAILED };
  }
  deps.onStep?.("confirming");
  let signature: string;
  try {
    signature = await deps.send(signed, swap.lastValidBlockHeight);
  } catch (error) {
    if (error instanceof NotSent || definitelyNotLanded(error)) return { kind: "failed", words: SWAP_FAILED };
    return { kind: "unknown", words: deps.unknown ?? SWAP_UNKNOWN };
  }
  return { kind: "swapped", signature };
}

/** A member's seat: the swap and `join_split` are one transaction, so they land or fail together. */
export async function swapAndSeat(deps: {
  prepare: () => Promise<{ bytes: Uint8Array; lastValidBlockHeight: bigint }>;
  sign: (transaction: Uint8Array) => Promise<Uint8Array>;
  send: (signed: Uint8Array, lastValidBlockHeight: bigint) => Promise<string>;
  onStep?: (step: SwapPhase) => void;
}): Promise<SwapOutcome> {
  deps.onStep?.("preparing");
  let built: { bytes: Uint8Array; lastValidBlockHeight: bigint };
  try {
    built = await deps.prepare();
  } catch (error) {
    return { kind: "failed", words: error instanceof SwapRefused ? error.message : SEAT_SWAP_FAILED };
  }
  deps.onStep?.("approving");
  let signed: Uint8Array;
  try {
    signed = await deps.sign(built.bytes);
  } catch (error) {
    if (walletDeclined(error)) return { kind: "declined" };
    return { kind: "failed", words: phoneWalletFailureWords(error) ?? SEAT_SWAP_FAILED };
  }
  deps.onStep?.("confirming");
  try {
    return { kind: "swapped", signature: await deps.send(signed, built.lastValidBlockHeight) };
  } catch (error) {
    if (error instanceof NotSent || definitelyNotLanded(error))
      return { kind: "failed", words: SEAT_SWAP_FAILED };
    return { kind: "unknown", words: SEAT_SWAP_UNKNOWN };
  }
}

export type SheetState =
  | { step: "loading" }
  | { step: "no-funds"; solReserved?: boolean; ticker: string; due: bigint; held: bigint }
  | { step: "error"; words: string }
  | { step: "list"; report: VerdictsReport; refused?: Refusal }
  | { step: "quoting"; report: VerdictsReport; token: TokenVerdict }
  /** `moved`: the quote taken at the press replaced the one shown, and waits for one more press. */
  | {
      step: "quote";
      report: VerdictsReport;
      token: TokenVerdict;
      quote: SwapQuote;
      note?: string;
      moved?: boolean;
      /** The swap and the Pack's payment share one transaction: one approval. */
      single?: boolean;
    }
  | {
      step: "swapping";
      report: VerdictsReport;
      token: TokenVerdict;
      quote: SwapQuote;
      phase: SwapPhase;
      single?: boolean;
    }
  | { step: "failed"; report: VerdictsReport; token: TokenVerdict; words: string }
  | { step: "unknown"; words: string }
  | { step: "paymentRequested" }
  | { step: "done" };

/** Why a token cannot pay right now. `needed`: what the swap spends of it, when the wallet holds less. */
export type Refusal = { mint: string; words: string; needed?: bigint };

export type SheetEvent =
  | { type: "open" }
  | { type: "loaded"; report: VerdictsReport; pageToken?: string }
  | { type: "unreadable"; words: string }
  | { type: "pick"; mint: string }
  | { type: "quoted"; mint: string; quote: SwapQuote; single?: boolean }
  /** `report` is the wallet as it was read at the press, when the refusal came from there. */
  | ({ type: "refused"; report?: VerdictsReport } & Refusal)
  /** The quote taken at the press spends much more than the one shown: its amounts replace the shown ones. */
  | { type: "requoted"; report: VerdictsReport; token: TokenVerdict; quote: SwapQuote; single?: boolean }
  | { type: "back" }
  | { type: "step"; step: SwapPhase }
  | { type: "outcome"; outcome: SwapOutcome };

export type SwapPhase = "preparing" | "approving" | "confirming";

export const INITIAL_SHEET: SheetState = { step: "loading" };

export const PRICE_MOVED =
  "The price moved, so this spends more than before. Check the amount, then press again.";
export const DECLINED_SWAP = "You declined in your wallet. Nothing was paid.";

export function sheetReduce(state: SheetState, event: SheetEvent): SheetState {
  switch (event.type) {
    case "open":
      return state.step === "swapping" ? state : INITIAL_SHEET;
    case "loaded":
      if (state.step !== "loading") return state;
      if (event.pageToken !== undefined && !event.report.tokens.length) {
        const due = BigInt(event.report.due);
        const held = BigInt(event.report.usdcHeld);
        if (held < due) {
          const ticker = cashtag(plain(event.pageToken)).slice(1).trim() || "this token";
          return { step: "no-funds", ticker, due, held, solReserved: event.report.solReserved };
        }
      }
      return { step: "list", report: event.report };
    case "unreadable":
      return state.step === "loading" ? { step: "error", words: event.words } : state;
    case "pick": {
      if (state.step !== "list" && state.step !== "quote") return state;
      const token = state.report.tokens.find((t) => t.mint === event.mint);
      if (!token || token.verdict === "cant-pay") return state;
      return { step: "quoting", report: state.report, token };
    }
    case "quoted":
      return state.step === "quoting" && state.token.mint === event.mint
        ? {
            step: "quote",
            report: state.report,
            token: state.token,
            quote: event.quote,
            single: event.single,
          }
        : state;
    case "refused":
      return (state.step === "quoting" || state.step === "swapping") && state.token.mint === event.mint
        ? {
            step: "list",
            report: event.report ?? state.report,
            refused: { mint: event.mint, words: event.words, needed: event.needed },
          }
        : state;
    case "requoted":
      return state.step === "swapping" && state.token.mint === event.token.mint
        ? {
            step: "quote",
            report: event.report,
            token: event.token,
            quote: event.quote,
            moved: true,
            single: event.single,
          }
        : state;
    case "back":
      return state.step === "quote" || state.step === "quoting" || state.step === "failed"
        ? { step: "list", report: state.report }
        : state;
    case "step":
      if (state.step === "quote" || state.step === "swapping")
        return {
          step: "swapping",
          report: state.report,
          token: state.token,
          quote: state.quote,
          phase: event.step,
          single: state.single,
        };
      return state;
    case "outcome": {
      if (state.step !== "swapping") return state;
      const { outcome } = event;
      if (outcome.kind === "swapped") return { step: "done" };
      if (outcome.kind === "unknown") return { step: "unknown", words: outcome.words };
      if (outcome.kind === "declined")
        return {
          step: "quote",
          report: state.report,
          token: state.token,
          quote: state.quote,
          note: DECLINED_SWAP,
          single: state.single,
        };
      return { step: "failed", report: state.report, token: state.token, words: outcome.words };
    }
  }
}
