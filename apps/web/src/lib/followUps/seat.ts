import { address } from "@solana/kit";
import { seatSettled } from "../packSplit/paidSeat";
import type { FollowUp } from "./port";

/** A seat in an open Pack Split, taken inside the Draw transaction: the seat and the Loan land together or not at all. */
export const seat: FollowUp<"seat"> = {
  check: seatSettled,
  rider: {
    ask: (choice) => ({ split: choice.seat }),
    expect: async (choice) => ({
      shown: { split: { split: address(choice.seat.split), answer: choice.seat.answer } },
    }),
    notLanded: "seat-gone",
  },
  after: async ({ choice }) => ({ ok: true, placed: { split: choice.seat.split } }),
};
