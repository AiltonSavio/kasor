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

/** A share of the most that can be borrowed, rounded down to the cent and never below the smallest Loan. */
export function quickAmount(range: AmountRange, share: number): bigint {
  const basis = 10_000;
  const raw = (range.max * BigInt(Math.round(share * basis))) / BigInt(basis);
  return clampAmount((raw / CENT) * CENT, range);
}
