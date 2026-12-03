export function glideValue(from: number, to: number, t: number): number {
  const eased = 1 - (1 - Math.min(1, Math.max(0, t))) ** 3;
  return Math.round((from + (to - from) * eased) * 100) / 100;
}

export const glideText = (value: number): string =>
  Number.isInteger(value) ? String(value) : value.toFixed(2);
