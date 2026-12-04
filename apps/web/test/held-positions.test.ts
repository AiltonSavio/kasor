import { describe, expect, it } from "vitest";
import { OVER_BET_SHOWN_SECONDS } from "../src/lib/looseBets";
import { groupPositions, heldPositions } from "../src/lib/pm/holdings";

const NOW = 1_800_000_000;
const market = (
  id: string,
  title = `Market ${id}?`,
  result: { winner: number; end: number } = { winner: 0, end: NOW + 3600 },
) => ({
  market: id,
  title,
  yes: `${id}-yes`,
  no: `${id}-no`,
  ...result,
});
const LOAN = { card: "pikachu", loanNumber: 3n };

describe("the positions on the Predictions screen", () => {
  it("lists every side the wallet holds, bought from the wallet or with a Loan, and names the Loan", () => {
    const held = heldPositions(
      [market("a"), market("b"), market("c")],
      new Set(["a-yes", "b-no", "b-yes"]),
      [{ ref: LOAN, position: { market: "b", side: "no", signature: "sig" } }],
      NOW,
    );
    expect(held).toEqual([
      { market: "a", title: "Market a?", side: "yes", winner: 0 },
      { market: "b", title: "Market b?", side: "yes", winner: 0 },
      { market: "b", title: "Market b?", side: "no", winner: 0, loan: LOAN },
    ]);
  });

  it("does not name a Loan whose bet was never confirmed, and leaves out a market whose title must not be shown", () => {
    const held = heldPositions(
      [market("a"), market("d", "Will the draw land?")],
      new Set(["a-no", "d-yes"]),
      [{ ref: LOAN, position: { market: "a", side: "no" } }],
      NOW,
    );
    expect(held).toEqual([{ market: "a", title: "Market a?", side: "no", winner: 0 }]);
  });

  it("keeps a lost side for a while after its market ends, then leaves it out; a winning side stays until claimed", () => {
    const ended = { winner: 1, end: NOW - 600 };
    const held = (now: number) =>
      heldPositions([market("e", "Market e?", ended)], new Set(["e-yes", "e-no"]), [], now).map(
        (h) => h.side,
      );
    expect(held(NOW)).toEqual(["yes", "no"]);
    expect(held(NOW - 600 + Number(OVER_BET_SHOWN_SECONDS))).toEqual(["yes"]);
  });

  it("groups winnings to claim first, then open markets, then sides that lost", () => {
    const groups = groupPositions([
      { side: "no", winner: 0 },
      { side: "yes", winner: 2 },
      { side: "yes", winner: 1 },
      { side: "no", winner: 2 },
    ] as const);
    expect(groups).toEqual({
      toClaim: [
        { side: "yes", winner: 1 },
        { side: "no", winner: 2 },
      ],
      open: [{ side: "no", winner: 0 }],
      ended: [{ side: "yes", winner: 2 }],
    });
  });
});
