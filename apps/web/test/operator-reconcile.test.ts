import { describe, expect, it } from "vitest";
import type { OperatorSale } from "@/server/checkout/operator";
import { readEarnings, reconcile } from "@/server/operator/reconcile";

// Collector Crypt credits Kasor 2% of each Pack from our machines in two halves: $0.25 when Ana's $25 Pack opens and
// $0.25 when its Card is sold back. The operator reads those figures from the portal's Earnings tab each month; the
// reconciliation sets Kasor's own record beside them and names every difference.
const VORTEX = "yu07w_vortex_25";
const AMBER = "yu07w_amber_50";
let n = 0;
const sale = (over: Partial<OperatorSale> = {}): OperatorSale => ({
  purchase: `p${++n}`,
  reservedAt: 1_800_000_000_000,
  wallet: "8xAnA1111111111111111111111111111111111111",
  pack: VORTEX,
  price: "25000000",
  paymentSignature: `Pay${n}`,
  delivered: true,
  resolved: false,
  channel: "page",
  page: "c".repeat(32),
  ...over,
});
const sold = (over: Partial<OperatorSale> = {}) =>
  sale({ sold: { amount: "22050000", signature: `Sale${n}` }, ...over });

describe("the monthly fee reconciliation", () => {
  it("finds no difference when the tab shows the $0.25 of a rip and the $0.25 of its sale", () => {
    const reading = readEarnings({
      readAt: "2027-01-31",
      machines: { [VORTEX]: { packs: 1, packFees: "0.25", buybackFees: "0.25", boughtBack: 1 } },
    });
    const result = reconcile([sold()], reading);
    expect(result.machines).toEqual([
      {
        machine: VORTEX,
        kasor: { packs: 1, packFees: 250_000n, buybackFees: 250_000n, boughtBack: 1 },
        earnings: { packs: 1, packFees: 250_000n, buybackFees: 250_000n, boughtBack: 1 },
      },
    ]);
    expect(result.differences).toEqual([]);
  });

  it("names Cards the tab bought back that the checkout never saw sold", () => {
    const reading = readEarnings({
      readAt: "2027-01-31",
      machines: { [VORTEX]: { packs: 2, packFees: "0.50", buybackFees: "0.50", boughtBack: 2 } },
    });
    const { differences } = reconcile([sold(), sale()], reading);
    expect(differences.map((d) => [d.field, d.kasor, d.earnings])).toEqual([
      ["buybackFees", "0.25 USDC", "0.5 USDC"],
      ["boughtBack", "1", "2"],
    ]);
    expect(differences[1].reason).toMatch(/the vault's own site/);
  });
  it("names packs Kasor delivered that the tab does not count", () => {
    const reading = readEarnings({
      readAt: "2027-01-31",
      machines: { [VORTEX]: { packs: 1, packFees: "0.25", buybackFees: "0", boughtBack: 0 } },
    });
    const { differences } = reconcile([sale(), sale()], reading);
    expect(differences.map((d) => [d.field, d.kasor, d.earnings])).toEqual([
      ["packs", "2", "1"],
      ["packFees", "0.5 USDC", "0.25 USDC"],
    ]);
    expect(differences[0].reason).toMatch(/partner key/);
  });

  it("names a fee that is not 2% when the counts agree", () => {
    const reading = readEarnings({
      readAt: "2027-01-31",
      machines: { [AMBER]: { packs: 1, packFees: "0.25", buybackFees: "0", boughtBack: 0 } },
    });
    const { differences } = reconcile([sale({ pack: AMBER, price: "50000000" })], reading);
    expect(differences).toEqual([
      expect.objectContaining({
        machine: AMBER,
        field: "packFees",
        kasor: "0.5 USDC",
        earnings: "0.25 USDC",
      }),
    ]);
    expect(differences[0].reason).toMatch(/fee on the portal's Machines page/);
  });

  it("counts only delivered, unrefunded packs from our own machines", () => {
    const { machines, differences } = reconcile(
      [
        sale({ delivered: false }),
        sale({ resolved: true }),
        sale({ pack: "pokemon_25" }),
        sale({ pack: null }),
      ],
      readEarnings({ readAt: "2027-01-31", machines: {} }),
    );
    expect([machines, differences]).toEqual([[], []]);
  });

  it("names a machine on the tab that is not one of ours", () => {
    const { differences } = reconcile(
      [],
      readEarnings({
        readAt: "2027-01-31",
        machines: { yu07w_unknown_25: { packs: 1, packFees: "0.25", buybackFees: "0", boughtBack: 0 } },
      }),
    );
    expect(differences).toEqual([
      expect.objectContaining({
        machine: "yu07w_unknown_25",
        field: "packs",
        reason: expect.stringMatching(/not in Kasor's table/),
      }),
    ]);
  });
});

describe("a reading of the Earnings tab", () => {
  it("refuses a reading it cannot take at its word", () => {
    const one = (f: Record<string, unknown>) => ({
      readAt: "2027-01-31",
      machines: { [VORTEX]: { packs: 1, packFees: "0.25", buybackFees: "0", boughtBack: 0, ...f } },
    });
    expect(() => readEarnings(one({ packFees: "$0.25" }))).toThrow(/packFees/);
    expect(() => readEarnings(one({ packs: -1 }))).toThrow(/packs/);
    expect(() => readEarnings(one({ boughtBack: 1.5 }))).toThrow(/boughtBack/);
    expect(() => readEarnings({ machines: {} })).toThrow(/readAt/);
  });
});
