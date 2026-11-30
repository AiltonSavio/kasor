// QA S10: after "Try with a demo wallet" the screen read "Need $25 more" while the starter funds were on their way.
import { describe, expect, it } from "vitest";
import { ripAction, starterIsFor } from "../src/lib/ripAction";

const base = { price: 25, hasWallet: true, balance: 0n, leaving: false, starterOnItsWay: false };

describe("the Rip button", () => {
  it("says how much more is needed when the balance is short and nothing is coming", () => {
    expect(ripAction(base)).toEqual({ label: "Need $25 more", disabled: true, note: "short" });
  });
  it("says the starter funds are being added while they are on their way, whatever the balance reads", () => {
    for (const balance of [0n, undefined, 5_000_000n]) {
      expect(ripAction({ ...base, balance, starterOnItsWay: true })).toEqual({
        label: "Adding your starter funds",
        disabled: true,
        note: "adding",
      });
    }
  });
  it("is a Rip with the price once the balance covers it", () => {
    expect(ripAction({ ...base, balance: 300_000_000n, starterOnItsWay: false })).toEqual({
      label: "Rip · $25",
      disabled: false,
      note: undefined,
    });
  });
  it("is a Rip without a wallet, so that it opens Connect", () => {
    expect(ripAction({ ...base, hasWallet: false, balance: undefined })).toEqual({
      label: "Rip · $25",
      disabled: false,
      note: undefined,
    });
  });
});

describe("the starter funds belong to one demo wallet (QA review 5)", () => {
  it("are on their way only while that wallet is connected", () => {
    expect(starterIsFor("demo1", "demo1")).toBe(true);
  });
  it("are not on their way for a real wallet that connects instead, or with no wallet", () => {
    expect(starterIsFor("demo1", "real1")).toBe(false);
    expect(starterIsFor("demo1", undefined)).toBe(false);
    expect(starterIsFor(undefined, "real1")).toBe(false);
  });
});
