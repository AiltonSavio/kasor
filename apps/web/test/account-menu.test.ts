import { describe, expect, it } from "vitest";
import { accountMenuReducer, initialMenu, pillAction, shortAddress } from "../src/lib/accountMenu";

describe("what the wallet button does", () => {
  it("opens the Connect wallet list when no wallet is connected", () => {
    expect(pillAction(undefined)).toBe("connect");
  });
  it("opens the account menu, never the Connect list again, when a wallet is connected", () => {
    expect(pillAction({ address: "4swUjH2vW5yQxVv9bW6mY1bP6C3mQ1Ea2R7x8Z5TKWhR" })).toBe("account");
  });
  it("shows the address short", () => {
    expect(shortAddress("4swUjH2vW5yQxVv9bW6mY1bP6C3mQ1Ea2R7x8Z5TKWhR")).toBe("4swU…KWhR");
  });
});

describe("the account menu's state", () => {
  it("opens and closes", () => {
    let s = initialMenu;
    s = accountMenuReducer(s, { type: "open" });
    expect(s.open).toBe(true);
    s = accountMenuReducer(s, { type: "close" });
    expect(s.open).toBe(false);
  });
  it("says Copied after a copy, and forgets it when the menu closes or opens again", () => {
    let s = accountMenuReducer(initialMenu, { type: "open" });
    s = accountMenuReducer(s, { type: "copied" });
    expect(s.copied).toBe(true);
    s = accountMenuReducer(s, { type: "close" });
    expect(s).toEqual({ open: false, copied: false, blocked: false });
    s = accountMenuReducer(s, { type: "open" });
    expect(s.copied).toBe(false);
  });
  it("closes when the wallet is disconnected", () => {
    const s = accountMenuReducer({ open: true, copied: true, blocked: true }, { type: "disconnect" });
    expect(s).toEqual({ open: false, copied: false, blocked: false });
  });
});
