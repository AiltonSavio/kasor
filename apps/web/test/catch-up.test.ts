import { describe, expect, it } from "vitest";
import { behind } from "../src/lib/loanModel/catchUp";

const deposited = (loanNumber: bigint) => ({ state: "deposited" as const, loanNumber });
const drawn = (loanNumber: bigint) => ({ state: "drawn" as const, loanNumber });

describe("a read lags behind a Draw this screen saw land", () => {
  it.each([
    ["the Loan still deposited", { borrow: {} }, deposited(4n), true],
    ["no Loan at all yet", { borrow: {} }, null, true],
    ["the Loan drawn", { borrow: {} }, drawn(4n), false],
    ["the same Loan still deposited", { borrow: { loanNumber: 4n } }, deposited(4n), true],
    ["no Loan at all, when a Loan number was expected", { borrow: { loanNumber: 4n } }, null, false],
    ["another Loan deposited since", { borrow: { loanNumber: 4n } }, deposited(5n), false],
    ["the expected Loan drawn", { borrow: { loanNumber: 4n } }, drawn(4n), false],
  ])("%s", (_name, landed, loan, lags) => {
    expect(behind(landed, { loan })).toBe(lags);
  });

  it("a read with nothing landed never lags", () => {
    expect(behind(undefined, { loan: deposited(1n) })).toBe(false);
  });
});

describe("a read lags behind a rip this screen saw land", () => {
  it("until the Card reads as the viewer's", () => {
    expect(behind({ ripped: true }, { loan: undefined, ours: false })).toBe(true);
    expect(behind({ ripped: true }, { loan: undefined, ours: true })).toBe(false);
  });
});
