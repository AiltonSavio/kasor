import { describe, expect, it } from "vitest";
import { lendingOn } from "@/lib/lendingOn";

const off = { split: false, borrow: false, ripAgain: false };
const none = { borrow: false, ripAgain: false };
const both = { borrow: true, ripAgain: true };

describe("Whether a screen shows Borrow and Rip again for a Card", () => {
  it("shows neither to Ana's Card from a token page with no Loan and Borrow switched off", () => {
    expect(lendingOn({ loan: false, from: off })).toEqual(none);
  });

  it("shows neither for a Card from a token checkout with no creator's page", () => {
    expect(lendingOn({ loan: false, from: null })).toEqual(none);
  });

  it("shows neither while it is not yet known where the Card was bought", () => {
    expect(lendingOn({ loan: false, from: undefined })).toEqual(none);
  });

  it("shows Borrow, and Rip again only as the page also offers it, when the creator's page switched Borrow on", () => {
    expect(lendingOn({ loan: false, from: { ...off, borrow: true } })).toEqual({
      borrow: true,
      ripAgain: false,
    });
    expect(lendingOn({ loan: false, from: { ...off, borrow: true, ripAgain: true } })).toEqual(both);
  });

  it("never offers Rip again without Borrow, whatever the page says", () => {
    expect(lendingOn({ loan: false, from: { ...off, ripAgain: true } })).toEqual(none);
  });

  it("shows neither on a Card from Kasor's own Packs: beta lends only where a creator's page turned it on", () => {
    expect(lendingOn({ loan: false, from: "kasor" })).toEqual(none);
  });

  it("keeps Borrow for a Card that already has a Loan, so a Loan from before stays reachable", () => {
    expect(lendingOn({ loan: true, from: off })).toEqual(both);
    expect(lendingOn({ loan: true, from: undefined })).toEqual(both);
  });
});
