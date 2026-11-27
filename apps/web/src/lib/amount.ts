export type AmountRange = { min: bigint; max: bigint };

const CENT = 10_000n;

/** Dollars with up to two decimals, as typed ("100", "12.5", "$1,234.56"), in USDC base units; undefined otherwise. */
export function parseAmount(text: string): bigint | undefined {
  const t = text.replace(/[$,\s]/g, "");
  const m = /^(\d*)(?:\.(\d{1,2}))?$/.exec(t);
  if (!m || (m[1] === "" && m[2] === undefined)) return undefined;
  const whole = BigInt(m[1] === "" ? "0" : (m[1] ?? "0"));
  const cents = BigInt((m[2] ?? "").padEnd(2, "0") || "0");
  return whole * 1_000_000n + cents * CENT;
}

/** An amount held inside what the Loan allows. */
export function clampAmount(amount: bigint, range: AmountRange): bigint {
  return amount < range.min ? range.min : amount > range.max ? range.max : amount;
}

/** A share of the most that can be borrowed, rounded down to the cent, with no floor: what the chip's own label says. */
export function shareAmount(range: AmountRange, share: number): bigint {
  const basis = 10_000;
  const raw = (range.max * BigInt(Math.round(share * basis))) / BigInt(basis);
  return (raw / CENT) * CENT;
}

/**
 * Whether a quick-pick chip shows as active: the amount equals the chip's own share (Max is the most), and that share is a
 * real amount to borrow. When a share falls below the smallest Loan, pressing the chip still snaps to the smallest Loan,
 * but the chip is not active: the amount is not what its label says.
 */
export function chipActive(range: AmountRange, amount: bigint | undefined, share: number): boolean {
  if (amount === undefined) return false;
  const own = share >= 1 ? range.max : shareAmount(range, share);
  return own >= range.min && own === amount;
}

/** A share of the most that can be borrowed, rounded down to the cent and never below the smallest Loan. */
export function quickAmount(range: AmountRange, share: number): bigint {
  const basis = 10_000;
  const raw = (range.max * BigInt(Math.round(share * basis))) / BigInt(basis);
  return clampAmount((raw / CENT) * CENT, range);
}

/** The slider has this many positions at most; a narrower range has one per cent. */
export const SLIDER_STEPS = 1000;

/** The number of slider positions for a range: one per cent when the range is narrow, otherwise SLIDER_STEPS. */
export function sliderSteps(range: AmountRange): number {
  const cents = Number((range.max - range.min) / CENT);
  return Math.max(1, Math.min(SLIDER_STEPS, cents));
}

/** The amount at a slider position (0 is the smallest Loan, the last is the most), to the cent and inside the range. */
export function amountAtStep(range: AmountRange, step: number): bigint {
  const steps = BigInt(sliderSteps(range));
  const at = BigInt(Math.max(0, Math.min(Number(steps), Math.round(step))));
  if (at === steps) return range.max;
  return clampAmount(range.min + (((range.max - range.min) * at) / steps / CENT) * CENT, range);
}

/** The slider position nearest an amount; an amount outside the range sits at the nearest end. */
export function stepOfAmount(range: AmountRange, amount: bigint): number {
  const steps = sliderSteps(range);
  const span = range.max - range.min;
  if (span <= 0n) return 0;
  const clamped = clampAmount(amount, range);
  return Math.round((Number(clamped - range.min) / Number(span)) * steps);
}

/** True when a chip's own share is below the smallest Loan: the chip cannot be used, and says what the smallest Loan is. */
export function chipBelowMinimum(range: AmountRange, share: number): boolean {
  return share < 1 && shareAmount(range, share) < range.min;
}

/** An amount as the text field shows it: dollars to the cent, rounded down so it never passes what it names, no trailing ".00". */
export function formatAmount(units: bigint): string {
  const cents = units / CENT;
  return `${cents / 100n}.${(cents % 100n).toString().padStart(2, "0")}`.replace(/\.00$/, "");
}
