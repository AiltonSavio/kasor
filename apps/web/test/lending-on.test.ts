import { describe, expect, it } from "vitest";
import { lendingOn } from "@/lib/lendingOn";

const off = { split: false, borrow: false, ripAgain: false };
const none = { borrow: false, ripAgain: false };
const both = { borrow: true, ripAgain: true };

describe("Whether a screen shows Borrow and Rip again for a Card", () => {
  it("shows neither to Ana's Card from a token page with no Loan and Borrow switched off", () => {
    expect(lendingOn({ loan: false, from: off, platform: true })).toEqual(none);
  });

  it("shows neither for a Card from a token checkout with no creator's page, even where the platform lends", () => {
    expect(lendingOn({ loan: false, from: null, platform: true })).toEqual(none);
  });

  it("shows neither while it is not yet known where the Card was bought", () => {
    expect(lendingOn({ loan: false, from: undefined, platform: true })).toEqual(none);
  });

  it("shows Borrow, and Rip again only as the page also offers it, when the creator's page switched Borrow on", () => {
    expect(lendingOn({ loan: false, from: { ...off, borrow: true }, platform: true })).toEqual({
      borrow: true,
      ripAgain: false,
    });
    expect(
      lendingOn({ loan: false, from: { ...off, borrow: true, ripAgain: true }, platform: true }),
    ).toEqual(both);
  });

  it("never offers Rip again without Borrow, whatever the page says", () => {
    expect(lendingOn({ loan: false, from: { ...off, ripAgain: true }, platform: true })).toEqual(none);
  });

  it("offers both on a Card from Kasor's own Packs only while the platform lends", () => {
    expect(lendingOn({ loan: false, from: "kasor", platform: true })).toEqual(both);
    expect(lendingOn({ loan: false, from: "kasor", platform: false })).toEqual(none);
  });

  it("keeps Borrow for a Card that already has a Loan, so a Loan from before stays reachable", () => {
    expect(lendingOn({ loan: true, from: off, platform: false })).toEqual(both);
    expect(lendingOn({ loan: true, from: undefined, platform: false })).toEqual(both);
  });
});
