// A Pack Split on its "What grade?" question, for the view tests and the /dev/screens fixtures (ticket 109).
import type { SplitSummary } from "../../src/lib/packSplit/types";

export const NOW = 1_800_000_000;
export const ME = "Me11111111111111111111111111111111111111111";
export const BEN = "RghiLB3WWCoFfRZJwPLAvSQE1vD2zqhetAv24tDAidu";

/** Filling: You hold PSA 10, Ben PSA 9, two answers free, 22 minutes left to fill. */
export function gradeSplit(over: Partial<SplitSummary> = {}): SplitSummary {
  return {
    address: "Split1111111111111111111111111111111111111",
    id: "8",
    state: "Open",
    machine: "pokemon_25",
    question: "grade",
    title: "What grade?",
    answers: [
      { label: "PSA 10", price: "8900000", holder: ME, refunded: false },
      { label: "PSA 9", price: "7480000", holder: BEN, refunded: false },
      { label: "PSA 8 or lower", price: "2830000", refunded: false },
      { label: "Not PSA", price: "5780000", refunded: false },
    ],
    joinDeadline: NOW + 1_320,
    buyDeadline: NOW + 1_920,
    decideDeadline: NOW + 90_000,
    ...over,
  };
}
