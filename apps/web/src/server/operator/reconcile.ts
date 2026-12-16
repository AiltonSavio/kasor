import { formatExact, parseUsdc } from "@/lib/money";
import { OWN_MACHINES } from "@/lib/ownMachines";
import { feeOf, PACK_FEE_BPS } from "../checkout/fees";
import type { OperatorSale } from "../checkout/operator";

/** One machine's figures as the portal's Earnings tab shows them; fees in USDC base units. */
export type Figures = { packs: number; packFees: bigint; buybackFees: bigint; boughtBack: number };
/** What the operator read from the Earnings tab: each of our machines' figures since launch. */
export type EarningsReading = { readAt: string; machines: Record<string, Figures> };
export type MachineLine = { machine: string; kasor: Figures; earnings: Figures };
export type Difference = {
  machine: string;
  field: keyof Figures;
  kasor: string;
  earnings: string;
  reason: string;
};
export type Reconciliation = { machines: MachineLine[]; differences: Difference[] };

const none = (): Figures => ({ packs: 0, packFees: 0n, buybackFees: 0n, boughtBack: 0 });

/**
 * Reads the file the operator fills from the Earnings tab: `{ readAt, machines: { <code>: { packs, packFees, buybackFees,
 * boughtBack } } }`, counts as whole numbers and fees as the dollars the tab shows ("0.25").
 */
export function readEarnings(raw: unknown): EarningsReading {
  const r = (raw ?? {}) as { readAt?: unknown; machines?: unknown };
  if (typeof r.readAt !== "string" || !r.readAt)
    throw new Error("The reading needs readAt: the day the tab was read.");
  if (typeof r.machines !== "object" || r.machines === null) throw new Error("The reading needs machines.");
  const machines: Record<string, Figures> = {};
  for (const [machine, f] of Object.entries(r.machines as Record<string, Record<string, unknown>>)) {
    const count = (field: "packs" | "boughtBack") => {
      const v = f?.[field];
      if (typeof v !== "number" || !Number.isSafeInteger(v) || v < 0)
        throw new Error(`${machine}: ${field} must be a whole number, not ${JSON.stringify(v)}.`);
      return v;
    };
    const fee = (field: "packFees" | "buybackFees") => {
      const v = f?.[field];
      try {
        return parseUsdc(String(v));
      } catch {
        throw new Error(
          `${machine}: ${field} must be dollars as the tab shows them, such as "0.25", not ${JSON.stringify(v)}.`,
        );
      }
    };
    machines[machine] = {
      packs: count("packs"),
      packFees: fee("packFees"),
      buybackFees: fee("buybackFees"),
      boughtBack: count("boughtBack"),
    };
  }
  return { readAt: r.readAt, machines };
}

export function reconcile(sales: OperatorSale[], reading: EarningsReading): Reconciliation {
  const kasor: Record<string, Figures> = {};
  for (const s of sales) {
    if (!s.delivered || s.resolved || !s.pack || !OWN_MACHINES[s.pack]) continue;
    const fee = feeOf(BigInt(s.price), PACK_FEE_BPS, 10_000);
    kasor[s.pack] ??= none();
    const f = kasor[s.pack];
    f.packs++;
    f.packFees += fee.atRip;
    if (s.sold) {
      f.boughtBack++;
      f.buybackFees += fee.atSale;
    }
  }
  const machines = [...new Set([...Object.keys(kasor), ...Object.keys(reading.machines)])]
    .sort()
    .map((machine) => ({
      machine,
      kasor: kasor[machine] ?? none(),
      earnings: reading.machines[machine] ?? none(),
    }));
  return { machines, differences: machines.flatMap(differencesOf) };
}

const FIELDS = ["packs", "packFees", "buybackFees", "boughtBack"] as const;
const plural = (n: bigint | number, word: string) => `${n} ${word}${n === 1 || n === 1n ? "" : "s"}`;

/** Why the tab and Kasor's record disagree on one field, by which side is ahead. */
function reasonFor(field: keyof Figures, line: MachineLine): string {
  const ahead = Number(line.earnings[field]) > Number(line.kasor[field]) ? "tab" : "kasor";
  const gap = (f: "packs" | "boughtBack") => Math.abs(line.earnings[f] - line.kasor[f]);
  switch (field) {
    case "packs":
      return ahead === "tab"
        ? `The tab counts ${plural(gap("packs"), "pack")} Kasor has not delivered: one opened with our key outside Kasor, or one whose payment Kasor has not proven yet.`
        : `Kasor delivered ${plural(gap("packs"), "pack")} the tab does not count: the pack request carried no partner key, or the tab has not caught up yet.`;
    case "boughtBack":
      return ahead === "tab"
        ? `The tab bought back ${plural(gap("boughtBack"), "Card")} the checkout never saw sold: sold on the vault's own site, or after the checkout ended. No owner's share is recorded for them.`
        : `The checkout saw ${plural(gap("boughtBack"), "sale")} the tab does not count: the tab has not caught up yet.`;
    default: {
      const count = field === "packFees" ? "packs" : "boughtBack";
      return line.kasor[count] === line.earnings[count]
        ? "The counts agree and the fees do not: compare the machine's fee on the portal's Machines page with 2%."
        : `Follows the ${count === "packs" ? "packs" : "Cards bought back"} above; if that gap does not explain it, compare the machine's fee on the portal's Machines page with 2%.`;
    }
  }
}

function differencesOf(line: MachineLine): Difference[] {
  const show = (v: number | bigint) => (typeof v === "bigint" ? formatExact(v) : String(v));
  if (!OWN_MACHINES[line.machine])
    return [
      {
        machine: line.machine,
        field: "packs",
        kasor: "0",
        earnings: show(line.earnings.packs),
        reason:
          "This machine is not in Kasor's table of own machines (src/lib/ownMachines.ts): add it there and sell it.",
      },
    ];
  return FIELDS.filter((field) => line.kasor[field] !== line.earnings[field]).map((field) => ({
    machine: line.machine,
    field,
    kasor: show(line.kasor[field]),
    earnings: show(line.earnings[field]),
    reason: reasonFor(field, line),
  }));
}
