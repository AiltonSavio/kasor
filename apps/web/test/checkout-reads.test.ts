import { describe, expect, it } from "vitest";
import { CheckoutRefused } from "../src/lib/checkout/api";
import {
  checkoutDepositRead,
  checkoutSessionRead,
  sessionInterval,
  tokenCheckoutRead,
} from "../src/lib/data/checkout";

const retryOf = (options: { retry?: unknown }) =>
  options.retry as (failures: number, error: unknown) => boolean;

describe("the checkout window's reads", () => {
  const deposit = retryOf(checkoutDepositRead("a".repeat(32), 12_750_000n));
  const session = retryOf(checkoutSessionRead("a".repeat(32)));

  it("ask again when Kasor's server is busy: prices that can't be read right now, an origin away for a moment", () => {
    // On devnet.kasor.app, 2026-12-10: CoinGecko's first answer took longer than the server waits, the window was told
    // 503 once and showed no worth in the app's token for the rest of the session, sold screen included.
    const busy = new CheckoutRefused(
      "Token prices can't be read right now. Try again in a minute.",
      503,
      "PRICES_OFF",
    );
    expect(deposit(0, busy)).toBe(true);
    expect(deposit(2, busy)).toBe(true);
    expect(session(0, new CheckoutRefused("Packs are away for a moment.", 503, "ORIGIN_UNREACHABLE"))).toBe(
      true,
    );
    expect(deposit(0, new TypeError("Failed to fetch"))).toBe(true);
  });

  it("never ask again after a refusal, and stop asking a busy server after a few tries", () => {
    expect(
      deposit(0, new CheckoutRefused("This app takes its deposits in USDC.", 409, "NO_DEPOSIT_TOKEN")),
    ).toBe(false);
    expect(session(0, new CheckoutRefused("No such session.", 404, "NOT_FOUND"))).toBe(false);
    expect(deposit(3, new CheckoutRefused("busy", 503, "PRICES_OFF"))).toBe(false);
  });
});

it.each([checkoutSessionRead, tokenCheckoutRead])("backs off on a session read limit", (read) => {
  const options = read("pack");
  const limited = new CheckoutRefused("Too many requests.", 429, "TOO_MANY");
  expect(retryOf(options)(0, limited)).toBe(true);
  const delay = options.retryDelay as (count: number, error: Error) => number;
  expect(delay(0, limited)).toBeGreaterThan(3000);
  expect(sessionInterval(true, limited)).toBe(60000);
  for (const status of [403, 404, 410])
    expect(retryOf(options)(0, new CheckoutRefused("Gone", status, undefined))).toBe(false);
});
