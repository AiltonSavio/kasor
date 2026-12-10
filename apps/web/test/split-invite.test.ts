import { describe, expect, it } from "vitest";
import { splitInvite } from "../src/lib/packSplit/invite";
import { gradeSplit, NOW } from "./fixtures/pack-split";

describe("the invite a shared split link shows", () => {
  it("names the pack, the question and the free seats from the cheapest, for a split still filling", () => {
    const invite = splitInvite(gradeSplit(), NOW);
    expect(invite.title).toBe("What grade? · Pack Split on Kasor");
    expect(invite.description).toBe(
      "Split a $25 Pokémon Meadow pack: take the answer you think is true, and if it is, the Card is yours. 2 of 4 seats free, from $2.83.",
    );
    expect(invite.pack).toBe("Pokémon Meadow · $25");
    expect(invite.seats).toEqual([
      { label: "PSA 10", price: "$8.90", free: false },
      { label: "PSA 9", price: "$7.48", free: false },
      { label: "PSA 8 or lower", price: "$2.83", free: true },
      { label: "Not PSA", price: "$5.78", free: true },
    ]);
  });

  it("says no seat is left once it has filled or its time ran out", () => {
    expect(splitInvite(gradeSplit({ state: "Full" }), NOW).description).toBe(
      "Split a $25 Pokémon Meadow pack: take the answer you think is true, and if it is, the Card is yours. No seat is left in this one.",
    );
    expect(splitInvite(gradeSplit(), NOW + 2_000).description).toContain("No seat is left in this one.");
  });

  it("falls back to Pack Split itself when the split can't be read", () => {
    const invite = splitInvite(undefined, NOW);
    expect(invite).toMatchObject({
      title: "A Pack Split on Kasor",
      description:
        "Split a pack with friends: each takes an answer about the Card inside, and the true answer gets the Card.",
      seats: [],
    });
    expect(invite.pack).toBeUndefined();
  });
});
