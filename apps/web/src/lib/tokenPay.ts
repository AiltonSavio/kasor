import type { TokenVerdict, VerdictsReport } from "@/server/tokenVerdicts";
import { definitelyNotLanded, NotSent } from "./chain";
import { phoneWalletFailureWords, walletDeclined } from "./rpcRetry";
import { type SwapQuote, SwapRefused } from "./tokenSwap";

export const SWAP_FAILED =
  "The swap did not go through. Nothing was paid and your tokens are still in your wallet.";
export const SWAP_UNKNOWN =
  "We could not confirm the swap yet. No pack was bought. Check your USDC before trying again.";

export const SEAT_OPEN_UNKNOWN =
  "We could not confirm the swap yet. No split was opened. Check your USDC before trying again.";
export const SEAT_SWAP_FAILED =
  "The swap and the seat did not go through. Nothing was paid and your tokens are still in your wallet.";
export const SEAT_SWAP_UNKNOWN =
  "We could not confirm your seat yet. Check the split and your tokens before trying again.";

/** Pack or Pump's chosen coin, when the wallet holds it and it can pay the pack: Rip then opens the sheet on it. */
export function payingCoin(report: VerdictsReport | undefined, mint: string): TokenVerdict | undefined {
  const token = report?.tokens.find((t) => t.mint === mint);
  return token?.verdict === "can-pay" ? token : undefined;
}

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
  | { step: "error"; words: string }
  | { step: "list"; report: VerdictsReport; refused?: { mint: string; words: string } }
  | { step: "quoting"; report: VerdictsReport; token: TokenVerdict }
  | { step: "quote"; report: VerdictsReport; token: TokenVerdict; quote: SwapQuote; note?: string }
  | {
      step: "swapping";
      report: VerdictsReport;
      token: TokenVerdict;
      quote: SwapQuote;
      phase: SwapPhase;
    }
  | { step: "failed"; report: VerdictsReport; token: TokenVerdict; words: string }
  | { step: "unknown"; words: string }
  | { step: "done" };

export type SheetEvent =
  | { type: "open" }
  | { type: "loaded"; report: VerdictsReport }
  | { type: "unreadable"; words: string }
  | { type: "pick"; mint: string }
  | { type: "quoted"; mint: string; quote: SwapQuote }
  | { type: "refused"; mint: string; words: string }
  | { type: "back" }
  | { type: "step"; step: SwapPhase }
  | { type: "outcome"; outcome: SwapOutcome };

export type SwapPhase = "preparing" | "approving" | "confirming";

export const INITIAL_SHEET: SheetState = { step: "loading" };

const DECLINED_SWAP = "You declined in your wallet. Nothing was paid.";

export function sheetReduce(state: SheetState, event: SheetEvent): SheetState {
  switch (event.type) {
    case "open":
      return state.step === "swapping" ? state : INITIAL_SHEET;
    case "loaded":
      return state.step === "loading" ? { step: "list", report: event.report } : state;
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
        ? { step: "quote", report: state.report, token: state.token, quote: event.quote }
        : state;
    case "refused":
      return state.step === "quoting" && state.token.mint === event.mint
        ? { step: "list", report: state.report, refused: { mint: event.mint, words: event.words } }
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
        };
      return { step: "failed", report: state.report, token: state.token, words: outcome.words };
    }
  }
}

export function formatTokenAmount(units: bigint, decimals: number, round: "up" | "down"): string {
  const one = 10n ** BigInt(decimals);
  const digits = units.toString().padStart(decimals, "0");
  const kept = units >= one ? 2 : digits.search(/[1-9]/) - (digits.length - decimals) + 4;
  const drop = decimals - kept;
  let scaled = units;
  if (drop > 0) {
    const unit = 10n ** BigInt(drop);
    scaled = units / unit + (round === "up" && units % unit !== 0n ? 1n : 0n);
  }
  const places = Math.min(kept, decimals);
  return (Number(scaled) / 10 ** places).toLocaleString("en-US", {
    minimumFractionDigits: units >= one ? places : 0,
    maximumFractionDigits: places,
  });
}
