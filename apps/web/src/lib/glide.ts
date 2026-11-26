/** The number shown `t` (0 to 1) of the way from `from` to `to`, eased out, to cents. */
export function glideValue(from: number, to: number, t: number): number {
  const eased = 1 - (1 - Math.min(1, Math.max(0, t))) ** 3;
  return Math.round((from + (to - from) * eased) * 100) / 100;
}

/** Digits for a gliding amount: whole when it is whole, otherwise two decimals; the last frame is the target text itself. */
export const glideText = (value: number): string =>
  Number.isInteger(value) ? String(value) : value.toFixed(2);
