import { describe, expect, it } from "vitest";
import type { WindowSession } from "../src/lib/checkout/session";
import { outcomeOf } from "../src/lib/checkout/tellApp";

const session = (over: Partial<WindowSession>): WindowSession => ({
  id: "s1",
  state: "opened",
  app: {
    id: "ben-perps",
    name: "Ben's Perps",
    theme: { accent: "#7c5cff", background: "#0b0b12", text: "#f4f4f8" },
  },
  packs: ["pokemon_25"],
  alwaysSell: false,
  returnUrl: "https://perps.example/deposit",
  ...over,
});

describe("what the window tells the app as it closes, by × or by its last button", () => {
  it("a sold Card is sold, with the amount, even when the Player closes instead of pressing Deposit", () => {
    const sold = session({ state: "sold", sale: { signature: "sig", amount: "32300000" } });
    expect(outcomeOf(sold)).toEqual({ session: "s1", status: "sold", amount: "32300000" });
  });

  it("a kept Card is kept", () => {
    expect(outcomeOf(session({ state: "kept" }))).toEqual({ session: "s1", status: "kept" });
  });

  it("anything unfinished is closed, naming the session so the app's server can still read it", () => {
    for (const state of ["opened", "paid", "revealed", "abandoned"] as const)
      expect(outcomeOf(session({ state })), state).toEqual({ session: "s1", status: "closed" });
  });

  it("a window whose session never opened has failed, with the reason; one still loading is closed", () => {
    expect(outcomeOf(undefined, "No such checkout session.")).toEqual({
      session: null,
      status: "failed",
      error: "No such checkout session.",
    });
    expect(outcomeOf(undefined)).toEqual({ session: null, status: "closed" });
  });
});
