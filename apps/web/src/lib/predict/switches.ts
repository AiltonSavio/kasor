import { MIN_GAP_SECONDS } from "./rule";

/**
 * Whether the 5- and 15-minute BTC rounds are offered. Off in this version: Jupiter could not build an order for any live round
 * on 2026-11-24 (`bisonfi_transaction_build_failed`; the Swap API answered "Failed to get quotes"). A round is bought through
 * `POST /orders` and `POST /execute` and settles in the swap. They come back when a build for a round succeeds, for which either
 * Jupiter's liquidity must exist for the round or the route must need an API key we do not send. The rule, the list code and the
 * tests for rounds stay in place behind this switch.
 */
export const ROUNDS_ENABLED = false;

/**
 * The gap before the Deadline that a market must close within, in the sandbox. A Loan on devnet lasts 15 minutes so that the automatic
 * sale can be watched, and the real gap (24 hours) would leave nothing to choose; the sandbox uses two minutes, which suits the short
 * crypto windows that resolve within minutes. Mainnet always uses the real gap.
 */
export const SANDBOX_GAP_SECONDS = 120n;

/** The gap a market must leave before the Deadline on this network: 24 hours on mainnet, the sandbox's short one elsewhere. The rule and the words about it both read this. */
export function gapSecondsFor(network: "mainnet" | "devnet"): bigint {
  return network === "mainnet" ? MIN_GAP_SECONDS : SANDBOX_GAP_SECONDS;
}

/** A gap in plain words: "24 hours", "2 minutes", "1 hour". */
export function gapWords(seconds: bigint): string {
  const unit = (n: bigint, word: string) => `${n} ${word}${n === 1n ? "" : "s"}`;
  if (seconds % 3600n === 0n) return unit(seconds / 3600n, "hour");
  if (seconds % 60n === 0n) return unit(seconds / 60n, "minute");
  return unit(seconds, "second");
}

/**
 * Whether Polymarket's 5- and 15-minute Up-or-Down series are offered. Mainnet never offers them (they are rounds by another name,
 * which are off). The sandbox does: its bets are simulated against the real market's price and result, and these are the only real
 * markets that close and resolve inside a 15-minute Loan.
 */
export function shortSeriesFor(network: "mainnet" | "devnet"): boolean {
  return network !== "mainnet";
}

/**
 * How long before a Loan's Deadline a pm-AMM market must close to be offered on that Loan: 6 hours on mainnet, so the result is in
 * before repayment. The sandbox's Loan lasts 15 minutes and a market lasts at least 12 hours, so it keeps every market and asks for no gap.
 */
export function pmGapSecondsFor(network: "mainnet" | "devnet"): bigint {
  return network === "mainnet" ? 21_600n : 0n;
}
