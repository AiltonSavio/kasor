/**
 * Whether the 5- and 15-minute BTC rounds are offered. Off in this version: Jupiter could not build an order for any live round
 * on 2026-11-24 (`bisonfi_transaction_build_failed`; the Swap API answered "Failed to get quotes"). A round is bought through
 * `POST /orders` and `POST /execute` and settles in the swap. They come back when a build for a round succeeds, for which either
 * Jupiter's liquidity must exist for the round or the route must need an API key we do not send. The rule, the list code and the
 * tests for rounds stay in place behind this switch.
 */
export const ROUNDS_ENABLED = false;
