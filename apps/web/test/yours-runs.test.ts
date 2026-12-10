import { describe, expect, it } from "vitest";
import { runsOf } from "../src/lib/yoursRuns";

const OTTER = "So11111111111111111111111111111111111111112";
const HERON = "HUVJkViaA5Ak6QGW34GJ4utvawfhYf54vcYBBkNM8C9V";
const BEETLE = "FEyMaoeTEPFw9ouWDqXzQs5BqRzmmJdXRsGpbaqsFTLB";

const bought = (
  card: string,
  fundedBy?: { card: string; loanNumber: string },
  payment = "paid" as const,
) => ({
  payment,
  card: { address: card, final: true },
  ...(fundedBy ? { fundedBy } : {}),
});

describe("a run in Your Cards", () => {
  it("joins Ana's Card on loan to the Card its borrowed money ripped", () => {
    const purchases = [bought(OTTER), bought(HERON, { card: OTTER, loanNumber: "359" })];
    expect(runsOf(purchases, [{ card: OTTER, loanNumber: 359n }])).toEqual([{ cards: [OTTER, HERON] }]);
  });

  it("is not a run once that Loan is repaid: its number no longer matches a drawn Loan", () => {
    const purchases = [bought(HERON, { card: OTTER, loanNumber: "359" })];
    expect(runsOf(purchases, [{ card: OTTER, loanNumber: 360n }])).toEqual([]);
    expect(runsOf(purchases, [])).toEqual([]);
  });

  it("counts only a pack that was paid for and delivered its Card", () => {
    const loans = [{ card: OTTER, loanNumber: 359n }];
    const link = { card: OTTER, loanNumber: "359" };
    expect(
      runsOf([{ payment: "failed", card: { address: HERON, final: true }, fundedBy: link }], loans),
    ).toEqual([]);
    expect(
      runsOf([{ payment: "paid", card: { address: HERON, final: false }, fundedBy: link }], loans),
    ).toEqual([]);
    expect(runsOf([{ payment: "paid", fundedBy: link }], loans)).toEqual([]);
  });

  it("lists every Card one Loan's money ripped, in the order they came", () => {
    const link = { card: OTTER, loanNumber: "359" };
    expect(runsOf([bought(HERON, link), bought(BEETLE, link)], [{ card: OTTER, loanNumber: 359n }])).toEqual([
      { cards: [OTTER, HERON, BEETLE] },
    ]);
  });

  it("is one run along a chain: the Card a Loan ripped borrowed in turn and ripped a third", () => {
    const purchases = [
      bought(HERON, { card: OTTER, loanNumber: "359" }),
      bought(BEETLE, { card: HERON, loanNumber: "2" }),
    ];
    const loans = [
      { card: OTTER, loanNumber: 359n },
      { card: HERON, loanNumber: 2n },
    ];
    expect(runsOf(purchases, loans)).toEqual([{ cards: [OTTER, HERON, BEETLE] }]);
    expect(runsOf(purchases, [loans[1]])).toEqual([{ cards: [HERON, BEETLE] }]);
  });

  it("lists a Card in one run only, even when two open Loans' purchases name it", () => {
    const purchases = [
      bought(BEETLE, { card: HERON, loanNumber: "2" }),
      bought(BEETLE, { card: OTTER, loanNumber: "359" }),
    ];
    const loans = [
      { card: HERON, loanNumber: 2n },
      { card: OTTER, loanNumber: 359n },
    ];
    expect(runsOf(purchases, loans)).toEqual([{ cards: [HERON, BEETLE] }]);
  });
});
