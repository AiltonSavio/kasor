import { formatCents, formatUsdc } from "./money";

const dollars = (n: number) =>
  `$${n.toLocaleString("en-US", { minimumFractionDigits: Number.isInteger(n) ? 0 : 2, maximumFractionDigits: 2 })}`;

/** Explain the share using the Card's current figures and flag a different stated Pack rate. */
export function buybackInfo(input: {
  /** The Buyback Price, in USDC base units. */
  buyback: bigint;
  /** Collector Crypt's insured value, in dollars. */
  insured: number | undefined;
  /** The rate the pack states for its buybacks, in percent, when the pack is known. */
  packPct?: number;
}): string | undefined {
  const { insured, packPct } = input;
  if (insured === undefined || !(insured > 0)) return undefined;
  const price = Number(input.buyback) / 1e6;
  const pct = Math.round((price / insured) * 100);
  const sum = `${formatUsdc(input.buyback)} ÷ ${dollars(insured)} = ${pct}%`;
  if (packPct !== undefined && Math.abs(pct - packPct) >= 1) {
    return `Collector Crypt's price for this Card is ${formatUsdc(input.buyback)}, which is ${pct}% of its insured value (${sum}). The pack states ${packPct}%: Collector Crypt worked its price from a different value than the one its record shows now. The Buyback Price is what a sale pays.`;
  }
  return `Collector Crypt buys this Card back for ${pct}% of its insured value (${sum}).`;
}

/** Keep cents on both tiles so the Player can check the arithmetic in the Buyback Price info box. */
export function shareFigures(input: { buyback: bigint; insured: number | undefined }): {
  insured: string | undefined;
  buyback: string;
} {
  const { insured } = input;
  if (insured === undefined || !(insured > 0)) {
    return {
      insured: insured === undefined ? undefined : dollarsWhole(insured),
      buyback: formatUsdc(input.buyback),
    };
  }
  return {
    insured: formatCents(BigInt(Math.round(insured * 100)) * 10_000n),
    buyback: formatCents(input.buyback),
  };
}

const dollarsWhole = (n: number) => `$${n.toLocaleString("en-US", { maximumFractionDigits: 0 })}`;
