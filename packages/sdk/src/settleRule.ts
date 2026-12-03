/**
 * The Settle rule: whether a caller may Settle a Loan at a price, or the program's error that refuses it. It mirrors
 * `rules::check_caller_and_price` check for check, in the program's order, with the time passed in. The cases in
 * programs/kasor/tests/cases/settle_rule.json hold the two together (ADR 0008). USDC in base units, times in unix seconds.
 */

export type SettleRuleInput = {
  /** The Loan's Player is the caller. */
  callerIsPlayer: boolean;
  now: bigint;
  deadline: bigint;
  recoveryAt: bigint;
  price: bigint;
  /** Principal plus fee. */
  debt: bigint;
  floor: bigint;
};

/** The program's errors the Settle rule can end in, in the order it checks them. */
export type SettleRuleError =
  | "PriceBelowDebt"
  | "OnlyPlayerBeforeDeadline"
  | "PriceBelowFloor"
  | "PriceDoesNotCoverDebt";

export type SettleAnswer = { ok: true } | { ok: false; error: SettleRuleError };

const refuse = (error: SettleRuleError): SettleAnswer => ({ ok: false, error });

/**
 * The Player may Settle at any time at a price that covers the debt; anyone else from the Deadline on at or above the
 * Floor, and from the Recovery Time on at any price that covers the debt.
 */
export function settleRule(input: SettleRuleInput): SettleAnswer {
  const { callerIsPlayer, now, deadline, recoveryAt, price, debt, floor } = input;
  if (callerIsPlayer || now >= recoveryAt) {
    if (price < debt) return refuse("PriceBelowDebt");
  } else {
    if (now < deadline) return refuse("OnlyPlayerBeforeDeadline");
    if (price < floor) return refuse("PriceBelowFloor");
  }
  if (price < debt) return refuse("PriceDoesNotCoverDebt");
  return { ok: true };
}
