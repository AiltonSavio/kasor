import { describe, expect, it } from "vitest";
import { ripAction, shortHint, starterIsFor } from "../src/lib/ripAction";

const base = { price: 25, hasWallet: true, balance: 0n, leaving: false, starterOnItsWay: false };

describe("the Rip button", () => {
  it("says how much more is needed when the balance is short and nothing is coming", () => {
    expect(ripAction(base)).toEqual({ label: "Need $25 more", disabled: true, note: "short" });
  });
  it("rounds what is missing up to the next cent, so adding it is enough (the hosted run of 2026-12-04)", () => {
    const ben = 40_953_000n;
    expect(ripAction({ ...base, price: 250, balance: ben }).label).toBe("Need $209.05 more");
    expect(ripAction({ ...base, price: 100, balance: ben }).label).toBe("Need $59.05 more");
    expect(ripAction({ ...base, price: 25, balance: 12_800_000n }).label).toBe("Need $12.20 more");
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

describe("paying with another token (ticket 112)", () => {
  const mainnet = { ...base, balance: 12_800_000n, swaps: true };
  it("keeps the button a Rip with the price on mainnet when the balance is short, and pays the rest with a token", () => {
    expect(ripAction(mainnet)).toEqual({
      label: "Rip · $25",
      disabled: false,
      note: "short",
      offer: "other-token",
    });
  });
  it("is never offered on devnet, where USDC has no market: the button says what is missing", () => {
    expect(ripAction({ ...mainnet, swaps: false })).toEqual({
      label: "Need $12.20 more",
      disabled: true,
      note: "short",
    });
  });
  it("is not offered when the balance covers the pack, without a wallet, or while starter funds are coming", () => {
    expect(ripAction({ ...mainnet, balance: 25_000_000n }).offer).toBeUndefined();
    expect(ripAction({ ...mainnet, hasWallet: false, balance: undefined }).offer).toBeUndefined();
    expect(ripAction({ ...mainnet, starterOnItsWay: true }).offer).toBeUndefined();
    expect(ripAction({ ...mainnet, leaving: true }).offer).toBeUndefined();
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

describe("the line under a Rip button that asks for more", () => {
  it("gives the starter refusal while the wallet is still empty, and points at the account's button", () => {
    const refusal = "Too many starter requests from this network. Try again in an hour.";
    expect(shortHint({ price: 25, balance: 0n, starterRefusal: refusal })).toBe(
      `${refusal} Your account has a button to ask again.`,
    );
  });

  it("gives the price and the balance once the wallet holds something, or when nothing was refused", () => {
    const plain = shortHint({ price: 25, balance: 5_000_000n, starterRefusal: undefined });
    expect(plain).toContain("This pack costs");
    expect(shortHint({ price: 25, balance: 5_000_000n, starterRefusal: "refused" })).toBe(plain);
  });
});
