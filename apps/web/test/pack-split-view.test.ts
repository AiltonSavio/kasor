// Ticket 77: what a split's page shows (2A while it fills and runs, 3A once the Card is decided), for the Player looking at it.
import { describe, expect, it } from "vitest";
import type { SplitSummary } from "../src/lib/packSplit/types";
import { formatPrice, formatWait, seatAction, splitCard, splitScreen } from "../src/lib/packSplit/view";

const NOW = 1_800_000_000;
const ME = "Me11111111111111111111111111111111111111111";
const BEN = "RghiLB3WWCoFfRZJwPLAvSQE1vD2zqhetAv24tDAidu";
const CARD = "D2FypwuduvUKScphba31rfVgzfgBUNeLUeS32Ni81s69";

function grade(over: Partial<SplitSummary> = {}): SplitSummary {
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

describe("a split's page", () => {
  it("while filling: the seats with You, the others' short addresses and the free prices; 2 of 4 and 22m", () => {
    expect(splitScreen(grade(), ME, NOW)).toEqual({
      stage: "filling",
      title: "What grade?",
      taken: 2,
      of: 4,
      fillsIn: 1_320,
      mine: 0,
      seats: [
        { label: "PSA 10", price: "8900000", holder: "You" },
        { label: "PSA 9", price: "7480000", holder: "RghiL...Aidu" },
        { label: "PSA 8 or lower", price: "2830000" },
        { label: "Not PSA", price: "5780000" },
      ],
    });
  });

  it("says, while it opens, when everyone is paid back if the Card cannot be decided", () => {
    const split = grade({ state: "Paid" });
    expect(splitScreen(split, ME, NOW)).toMatchObject({ stage: "opening", paidBackBy: split.decideDeadline });
  });

  it("names the steps after it fills: buying, then opening", () => {
    expect(splitScreen(grade({ state: "Full" }), ME, NOW).stage).toBe("buying");
    expect(splitScreen(grade({ state: "Paid" }), ME, NOW).stage).toBe("opening");
  });

  it("once decided: Yours for the holder of the true answer, lost for the others, decided for a visitor", () => {
    const decided = grade({ state: "Closed", outcome: { card: CARD, answer: 0 } });
    expect(splitScreen(decided, ME, NOW)).toMatchObject({ stage: "won", card: CARD, winner: 0 });
    expect(splitScreen(decided, BEN, NOW)).toMatchObject({ stage: "lost", card: CARD, winner: 0, mine: 1 });
    expect(splitScreen(decided, undefined, NOW)).toMatchObject({ stage: "decided", card: CARD, winner: 0 });
  });

  it("says the money came back when the split did not fill, was not bought, or no Card came", () => {
    expect(splitScreen(grade({ joinDeadline: NOW - 1 }), ME, NOW).stage).toBe("refunding");
    const refunded = grade({
      state: "Refunding",
      answers: grade().answers.map((a) => ({ ...a, refunded: true })),
    });
    expect(splitScreen(refunded, ME, NOW).stage).toBe("refunded");
    expect(splitScreen(grade({ state: "Closed" }), ME, NOW).stage).toBe("refunded");
    expect(splitScreen(grade({ state: "Paid", decideDeadline: NOW - 1 }), ME, NOW).stage).toBe("reimbursing");
    expect(splitScreen(grade({ state: "Reimbursed" }), ME, NOW).stage).toBe("reimbursed");
  });
});

describe("what pressing a seat does while the split fills (ticket 109)", () => {
  it("a free seat invites for its holder, takes for a visitor with a wallet, and connects one without", () => {
    const filling = grade();
    expect(seatAction(splitScreen(filling, ME, NOW), 2, true)).toBe("invite");
    expect(seatAction(splitScreen(filling, undefined, NOW), 2, true)).toBe("take");
    expect(seatAction(splitScreen(filling, undefined, NOW), 3, false)).toBe("connect");
  });

  it("a taken seat, and any seat once the split stops filling, does nothing", () => {
    expect(seatAction(splitScreen(grade(), undefined, NOW), 1, true)).toBeUndefined();
    expect(seatAction(splitScreen(grade({ state: "Full" }), undefined, NOW), 2, true)).toBeUndefined();
    expect(
      seatAction(splitScreen(grade({ joinDeadline: NOW - 1 }), undefined, NOW), 2, true),
    ).toBeUndefined();
  });
});

describe("the wait as the seats show it", () => {
  it("reads 22m, 1m under a minute, and hours with padded minutes", () => {
    expect(formatWait(1_320)).toBe("22m");
    expect(formatWait(20)).toBe("1m");
    expect(formatWait(3_900)).toBe("1h 05m");
  });
});

describe("a split's prices", () => {
  it("always show cents, rounded to the nearest", () => {
    expect(formatPrice(15_002_858n)).toBe("$15.00");
    expect(formatPrice(9_997_142n)).toBe("$10.00");
    expect(formatPrice(2_830_000n)).toBe("$2.83");
  });
});

describe("the split card under Rip (ticket 77, mockup M4)", () => {
  const prices = [
    {
      id: "gen1",
      title: "Is it a Gen 1 Pokémon?",
      answers: [
        { label: "Gen 1 Pokémon", price: "10570000", odds: 38 },
        { label: "Anything else", price: "14430000", odds: 62 },
      ],
    },
    {
      id: "tier",
      title: "Which tier?",
      answers: [
        { label: "Common", price: "14840000", odds: 75 },
        { label: "Epic", price: "1430000", odds: 1 },
      ],
    },
  ] as never;
  const filling = (holders: (string | undefined)[], state = "Open") =>
    ({ state, answers: holders.map((holder) => ({ label: "x", price: "1", holder })) }) as never;

  it("names the cheapest seat on the pack and how many splits are filling, with a dot for each Player in them", () => {
    expect(splitCard(prices, [filling(["A", undefined]), filling(["B", "C", undefined, undefined])])).toEqual(
      {
        line: "2 splits filling · seats from $1.43",
        players: 3,
      },
    );
  });

  it("says one split, and only the cheapest seat when none is filling", () => {
    expect(splitCard(prices, [filling(["A", undefined])]).line).toBe("1 split filling · seats from $1.43");
    expect(splitCard(prices, [filling(["A", "B"], "Full")])).toEqual({
      line: "Seats from $1.43",
      players: 0,
    });
  });
});
