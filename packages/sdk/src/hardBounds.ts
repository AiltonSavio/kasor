/**
 * The program's hard bounds on the Config's Loan settings (programs/card_margin/src/state.rs, `HARD_MAX_*`): `initialize` and
 * `update_config` refuse a setting past them with SettingOutOfBounds. USDC in base units. test/hardBounds.test.ts holds this
 * copy to the program's source.
 */
export const HARD_BOUNDS = {
  maxDrawBps: 9_500,
  feeBps: 500,
  /** The share with its fee on top: `maxDrawBps * (10_000 + feeBps) <= maxDebtBps * 10_000`. */
  maxDebtBps: 9_600,
  maxLoan: 500_000_000n,
  maxOutstanding: 5_000_000_000n,
} as const;
