import { formatCents, formatUsdc } from "./money";

const dollars = (n: number) =>
  `$${n.toLocaleString("en-US", { minimumFractionDigits: Number.isInteger(n) ? 0 : 2, maximumFractionDigits: 2 })}`;

export function buybackInfo(input: {
  buyback: bigint;
  insured: number | undefined;
  packPct?: number;
}): string | undefined {
  const { insured, packPct } = input;
  if (insured === undefined || !(insured > 0)) return undefined;
  const pct = Math.round((Number(input.buyback) / 1e6 / insured) * 100);
  const sale = `A sale pays ${formatUsdc(input.buyback)}, ${pct}% of the Card's insured value of ${dollars(insured)}.`;
  if (packPct === undefined || Math.abs(pct - packPct) < 1) return sale;
  return pct < packPct
    ? `This Pack lists a buyback of ${packPct}% of insured value. This Card's offer is ${formatUsdc(input.buyback)}, ${pct}% of its ${dollars(insured)} insured value.`
    : `${sale} The pack states ${packPct}%.`;
}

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

export function borrowInfo(input: {
  maxDrawBps: number;
  maxLoan: bigint;
  binding: "card" | "loan" | "total" | "pool";
}): string {
  const share = `Kasor lends up to ${input.maxDrawBps / 100}% of the Buyback Price.`;
  return input.binding === "loan"
    ? `${share} The Loan cap of ${formatUsdc(input.maxLoan)} is what limits this Card.`
    : share;
}
