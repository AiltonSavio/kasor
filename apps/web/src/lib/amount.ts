export type AmountRange = { min: bigint; max: bigint };

const CENT = 10_000n;

export function parseAmount(text: string): bigint | undefined {
  const t = text.replace(/[$,\s]/g, "");
  const m = /^(\d*)(?:\.(\d{1,2}))?$/.exec(t);
  if (!m || (m[1] === "" && m[2] === undefined)) return undefined;
  const whole = BigInt(m[1] === "" ? "0" : (m[1] ?? "0"));
  const cents = BigInt((m[2] ?? "").padEnd(2, "0") || "0");
  return whole * 1_000_000n + cents * CENT;
}

export function clampAmount(amount: bigint, range: AmountRange): bigint {
  return amount < range.min ? range.min : amount > range.max ? range.max : amount;
}

export function shareAmount(range: AmountRange, share: number): bigint {
  const basis = 10_000;
  const raw = (range.max * BigInt(Math.round(share * basis))) / BigInt(basis);
  return (raw / CENT) * CENT;
}

export function chipActive(range: AmountRange, amount: bigint | undefined, share: number): boolean {
  if (amount === undefined) return false;
  const own = share >= 1 ? range.max : shareAmount(range, share);
  return own >= range.min && own === amount;
}

export function quickAmount(range: AmountRange, share: number): bigint {
  const basis = 10_000;
  const raw = (range.max * BigInt(Math.round(share * basis))) / BigInt(basis);
  return clampAmount((raw / CENT) * CENT, range);
}

export const SLIDER_STEPS = 1000;

export function sliderSteps(range: AmountRange): number {
  const cents = Number((range.max - range.min) / CENT);
  return Math.max(1, Math.min(SLIDER_STEPS, cents));
}

export function amountAtStep(range: AmountRange, step: number): bigint {
  const steps = BigInt(sliderSteps(range));
  const at = BigInt(Math.max(0, Math.min(Number(steps), Math.round(step))));
  if (at === steps) return range.max;
  return clampAmount(range.min + (((range.max - range.min) * at) / steps / CENT) * CENT, range);
}

export function stepOfAmount(range: AmountRange, amount: bigint): number {
  const steps = sliderSteps(range);
  const span = range.max - range.min;
  if (span <= 0n) return 0;
  const clamped = clampAmount(amount, range);
  return Math.round((Number(clamped - range.min) / Number(span)) * steps);
}

export function chipBelowMinimum(range: AmountRange, share: number): boolean {
  return share < 1 && shareAmount(range, share) < range.min;
}

export function formatAmount(units: bigint): string {
  const cents = units / CENT;
  return `${cents / 100n}.${(cents % 100n).toString().padStart(2, "0")}`.replace(/\.00$/, "");
}
