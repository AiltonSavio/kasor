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
