import { formatCents, formatUsdc } from "./money";

const dollars = (n: number) =>
  `$${n.toLocaleString("en-US", { minimumFractionDigits: Number.isInteger(n) ? 0 : 2, maximumFractionDigits: 2 })}`;

/**
 * What the Buyback Price is a share of, said with its reference: the insured value shown beside it. A bare "100%" under a
 * $13 Buyback Price next to a $16 insured value (Seeker run 2026-11-26) was the pack's stated rate, a share of a value the
 * screen did not show. The share here is worked from the two figures on the screen, so it always agrees with them, and when
 * it is not the pack's stated rate the sentence behind the info button shows the arithmetic and says which figure a sale pays.
 * Nothing is said when there is no insured value to be a share of.
 */
export function buybackShare(input: {
  /** The Buyback Price, in USDC base units. */
  buyback: bigint;
  /** Collector Crypt's insured value, in dollars. */
  insured: number | undefined;
  /** The rate the pack states for its buybacks, in percent, when the pack is known. */
  packPct?: number;
}): { text: string; info: string } | undefined {
  const { insured, packPct } = input;
  if (insured === undefined || !(insured > 0)) return undefined;
  const price = Number(input.buyback) / 1e6;
  const pct = Math.round((price / insured) * 100);
  const sum = `${formatUsdc(input.buyback)} ÷ ${dollars(insured)} = ${pct}%`;
  // The insured value itself is in the tile beside this one, in whole dollars. When it has cents, the figure the share was
  // worked from is given here, so "$22" beside "$22" never reads 98% without a reason (it is $22 of $22.37).
  const text = Number.isInteger(insured)
    ? `${pct}% of insured value`
    : `${pct}% of the ${dollars(insured)} insured value`;
  if (packPct !== undefined && Math.abs(pct - packPct) >= 1) {
    return {
      text,
      info: `Collector Crypt's price for this Card is ${formatUsdc(input.buyback)}, which is ${pct}% of its insured value (${sum}). The pack states ${packPct}%: Collector Crypt worked its price from a different value than the one its record shows now. The Buyback Price is what a sale pays.`,
    };
  }
  return {
    text,
    info: `Collector Crypt buys this Card back for ${pct}% of its insured value (${sum}).`,
  };
}

/**
 * The insured value and the Buyback Price as the two tiles show them when the share ("98% of the insured value") is said beside
 * them: both with cents, so that "$13" over "98% of the $13.20 insured value" cannot happen and the percentage can be checked
 * on the screen. Without a share, the tiles keep their short forms.
 */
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
