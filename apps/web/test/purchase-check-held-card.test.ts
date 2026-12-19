import { describe, expect, it } from "vitest";
import { heldCards, sellingHeld } from "../scripts/purchase-check/heldCard";
import { Stopped } from "../scripts/purchase-check/report";

const ANA = { card: "CardOfAna", wallet: "Ana" };
const BEN = { card: "CardOfBen", wallet: "Ben" };
const CAI = { card: "CardOfCai", wallet: "Cai" };

/** A finder over a fixed list of pulls, skipping what it is told has moved, as `findCard` does. */
function finder(pulls: (typeof ANA)[]) {
  const asked: string[][] = [];
  return {
    asked,
    find: async (moved: ReadonlySet<string>) => {
      asked.push([...moved]);
      const next = pulls.find((p) => !moved.has(p.card));
      if (!next)
        throw new Stopped("a Card to sell", "No recent pull is a Card its winner still holds.", "skip");
      return next;
    },
  };
}

describe("the Card a purchase check sells", () => {
  it("is found once and shared by every sale path while its holder keeps it", async () => {
    const pulls = finder([ANA, BEN]);
    const cards = heldCards(pulls.find);
    expect(await cards.current()).toEqual(ANA);
    expect(await cards.current()).toEqual(ANA);
    expect(pulls.asked).toEqual([[]]);
  });

  it("is found again, past the one that moved, when its holder sold it during the run", async () => {
    const pulls = finder([ANA, BEN]);
    const cards = heldCards(pulls.find);
    // Ana still holds her Card when the path starts, and has sold it by the time its sale is asked for.
    const held = new Set(["CardOfAna", "CardOfBen"]);
    const sold: string[] = [];
    const answer = await sellingHeld(
      cards,
      async (h) => held.has(h.card),
      async (h) => {
        sold.push(h.card);
        if (h.card === "CardOfAna") held.delete(h.card);
        if (!held.has(h.card)) throw new Error("This wallet does not hold the card");
        return `sold ${h.card}`;
      },
    );
    expect(answer).toBe("sold CardOfBen");
    expect(sold).toEqual(["CardOfAna", "CardOfBen"]);
    expect(await cards.current()).toEqual(BEN);
  });

  it("is not run at all when it has moved before the path starts", async () => {
    const pulls = finder([ANA, BEN]);
    const cards = heldCards(pulls.find);
    const sold: string[] = [];
    await sellingHeld(
      cards,
      async (h) => h.card !== "CardOfAna",
      async (h) => void sold.push(h.card),
    );
    expect(sold).toEqual(["CardOfBen"]);
  });

  it("is not run at all when every Card has moved: the step is not run, it does not fail", async () => {
    const cards = heldCards(finder([ANA, BEN, CAI]).find);
    const sale = sellingHeld(
      cards,
      async () => false,
      async () => "sold",
    );
    await expect(sale).rejects.toMatchObject({ what: "a Card to sell", state: "skip" });
  });

  it("stops looking after two Cards moved under it, and does not fail", async () => {
    const cards = heldCards(finder([ANA, BEN, CAI]).find);
    let checks = 0;
    // Each Card is held when looked at and gone when sold: the market is moving faster than the check.
    const sale = sellingHeld(
      cards,
      async () => ++checks % 2 === 1,
      async () => {
        throw new Error("This wallet does not hold the card");
      },
    );
    await expect(sale).rejects.toMatchObject({ state: "skip" });
    expect((await sale.catch((e: Stopped) => e)).message).toContain("moved");
  });

  it("fails as before when its holder still has it: the refusal is then a fault", async () => {
    const cards = heldCards(finder([ANA, BEN]).find);
    const sale = sellingHeld(
      cards,
      async () => true,
      async () => {
        throw new Stopped("the sale as the server issues it", "This wallet does not hold the card");
      },
    );
    await expect(sale).rejects.toMatchObject({ what: "the sale as the server issues it", state: "fail" });
  });
});
