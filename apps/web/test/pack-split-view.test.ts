import { describe, expect, it } from "vitest";
import {
  formatPrice,
  formatWait,
  MISSING_AFTER_MS,
  seatAction,
  splitCard,
  splitCardArt,
  splitMissing,
  splitScreen,
} from "../src/lib/packSplit/view";
import { BEN, gradeSplit, ME, NOW } from "./fixtures/pack-split";

const CARD = "D2FypwuduvUKScphba31rfVgzfgBUNeLUeS32Ni81s69";

describe("a split's page", () => {
  it("while filling: the seats with You, the others' short addresses and the free prices; 2 of 4 and 22m", () => {
    expect(splitScreen(gradeSplit(), ME, NOW)).toEqual({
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
    const split = gradeSplit({ state: "Paid" });
    expect(splitScreen(split, ME, NOW)).toMatchObject({ stage: "opening", paidBackBy: split.decideDeadline });
  });

  it("names the steps after it fills: buying, then opening", () => {
    expect(splitScreen(gradeSplit({ state: "Full" }), ME, NOW).stage).toBe("buying");
    expect(splitScreen(gradeSplit({ state: "Paid" }), ME, NOW).stage).toBe("opening");
  });

  it("once decided: Yours for the holder of the true answer, lost for the others, decided for a visitor", () => {
    const decided = gradeSplit({ state: "Closed", outcome: { card: CARD, answer: 0 } });
    expect(splitScreen(decided, ME, NOW)).toMatchObject({ stage: "won", card: CARD, winner: 0 });
    expect(splitScreen(decided, BEN, NOW)).toMatchObject({ stage: "lost", card: CARD, winner: 0, mine: 1 });
    expect(splitScreen(decided, undefined, NOW)).toMatchObject({ stage: "decided", card: CARD, winner: 0 });
  });

  it("says the money came back when the split did not fill, was not bought, or no Card came", () => {
    expect(splitScreen(gradeSplit({ joinDeadline: NOW - 1 }), ME, NOW).stage).toBe("refunding");
    const refunded = gradeSplit({
      state: "Refunding",
      answers: gradeSplit().answers.map((a) => ({ ...a, refunded: true })),
    });
    expect(splitScreen(refunded, ME, NOW).stage).toBe("refunded");
    expect(splitScreen(gradeSplit({ state: "Closed" }), ME, NOW).stage).toBe("refunded");
    expect(splitScreen(gradeSplit({ state: "Paid", decideDeadline: NOW - 1 }), ME, NOW).stage).toBe(
      "reimbursing",
    );
    expect(splitScreen(gradeSplit({ state: "Reimbursed" }), ME, NOW).stage).toBe("reimbursed");
  });
});

describe("what pressing a seat does while the split fills (ticket 109)", () => {
  it("a free seat invites for its holder, takes for a visitor with a wallet, and connects one without", () => {
    const filling = gradeSplit();
    expect(seatAction(splitScreen(filling, ME, NOW), 2, true)).toBe("invite");
    expect(seatAction(splitScreen(filling, undefined, NOW), 2, true)).toBe("take");
    expect(seatAction(splitScreen(filling, undefined, NOW), 3, false)).toBe("connect");
  });

  it("a taken seat, and any seat once the split stops filling, does nothing", () => {
    expect(seatAction(splitScreen(gradeSplit(), undefined, NOW), 1, true)).toBeUndefined();
    expect(seatAction(splitScreen(gradeSplit({ state: "Full" }), undefined, NOW), 2, true)).toBeUndefined();
    expect(
      seatAction(splitScreen(gradeSplit({ joinDeadline: NOW - 1 }), undefined, NOW), 2, true),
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

describe("the art on a pack's split card", () => {
  const pull = (n: number, image?: string) => ({ address: `Pull${n}`, image });
  it("is the three Cards most recently pulled from the pack", () => {
    const pulls = [pull(1, "a.webp"), pull(2, "b.webp"), pull(3, "c.webp"), pull(4, "d.webp")];
    expect(splitCardArt(pulls, [])).toEqual(["a.webp", "b.webp", "c.webp"]);
  });

  it("is filled from the Cards the pack holds when it has too few pulls with a picture, never showing a Card twice", () => {
    const pulls = [pull(1, "a.webp"), pull(2)];
    const held = [pull(1, "a.webp"), pull(7, "top.webp"), pull(8, "next.webp"), pull(9, "more.webp")];
    expect(splitCardArt(pulls, held)).toEqual(["a.webp", "top.webp", "next.webp"]);
  });

  it("is nothing for a pack with no pictures at all", () => {
    expect(splitCardArt([], [pull(1)])).toEqual([]);
  });
});

describe("a split's page while its split is not on the server's list", () => {
  it("keeps waiting for a split just opened: the server can be a few seconds behind the chain", () => {
    expect(splitMissing(0)).toBe("waiting");
    expect(splitMissing(MISSING_AFTER_MS - 1)).toBe("waiting");
  });

  it("says it could not be found once the wait is over", () => {
    expect(splitMissing(MISSING_AFTER_MS)).toBe("missing");
  });
});
