/** The three parts of the value bar as fractions of the insured value, each capped at the whole. */
export function valueBar(v: { insured: number; buyback: number; borrowUpTo: number }): {
  borrow: number;
  buyback: number;
  insured: number;
} {
  if (!(v.insured > 0)) return { borrow: 0, buyback: 0, insured: 0 };
  const part = (n: number) => Math.min(1, Math.max(0, n / v.insured));
  return { borrow: part(v.borrowUpTo), buyback: part(v.buyback), insured: 1 };
}

/** The share of a Buyback Window already gone, 0 to 1; undefined when its end is not known. */
export function windowFraction(endsAt: Date | undefined, now: Date, lengthMs: number): number | undefined {
  if (!endsAt) return undefined;
  const start = endsAt.getTime() - lengthMs;
  return Math.min(1, Math.max(0, (now.getTime() - start) / lengthMs));
}
