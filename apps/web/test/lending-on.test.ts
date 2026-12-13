import { describe, expect, it } from "vitest";
import { lendingOn } from "@/lib/lendingOn";

const off = { split: false, borrow: false, ripAgain: false };

describe("Whether a screen shows Borrow and Rip again for a Card", () => {
  it("shows neither to Ana's Card from a token page with no Loan and Borrow switched off", () => {
    expect(lendingOn({ loan: false, page: off })).toEqual({ borrow: false, ripAgain: false });
  });

  it("shows neither for a Card that came from no creator's page and has no Loan", () => {
    expect(lendingOn({ loan: false, page: undefined })).toEqual({ borrow: false, ripAgain: false });
  });

  it("shows Borrow, and Rip again only as the page also offers it, when the creator's page switched Borrow on", () => {
    expect(lendingOn({ loan: false, page: { ...off, borrow: true } })).toEqual({
      borrow: true,
      ripAgain: false,
    });
    expect(lendingOn({ loan: false, page: { ...off, borrow: true, ripAgain: true } })).toEqual({
      borrow: true,
      ripAgain: true,
    });
  });

  it("never offers Rip again without Borrow, whatever the page says", () => {
    expect(lendingOn({ loan: false, page: { ...off, ripAgain: true } })).toEqual({
      borrow: false,
      ripAgain: false,
    });
  });

  it("keeps Borrow for a Card that already has a Loan, so a Loan from before stays reachable", () => {
    expect(lendingOn({ loan: true, page: off })).toEqual({ borrow: true, ripAgain: true });
    expect(lendingOn({ loan: true, page: undefined })).toEqual({ borrow: true, ripAgain: true });
  });
});
