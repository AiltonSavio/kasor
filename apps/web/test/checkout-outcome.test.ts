import {
  type BrowserEnv,
  MESSAGE_TYPE,
  openPackCheckout,
  readCheckoutReturn,
  returnWith,
} from "@kasor/checkout";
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
  look: { ribbon: "show", reveal: "rip" },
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
it("returns the same deposit with the USDC sale for either execution", () => {
  const deposit = { mint: "sol", amount: "428100000", decimals: 9 };
  for (const extra of [
    { swap: { ...deposit, signature: "sig2" } },
    { rehearsedSwap: { ...deposit, rehearsed: true as const } },
  ])
    expect(
      outcomeOf(session({ state: "sold", sale: { signature: "sig", amount: "31000000" }, ...extra })),
    ).toEqual({ session: "s1", status: "sold", amount: "31000000", deposit });
});
it.each(["popup", "redirect"] as const)(
  "carries the token through the actual package by %s",
  async (mode) => {
    const deposit = { mint: "sol", amount: "428100000", decimals: 9 };
    const outcome = {
      ...outcomeOf(
        session({
          state: "sold",
          sale: { signature: "sig", amount: "31000000" },
          rehearsedSwap: { ...deposit, rehearsed: true },
        }),
      ),
      nonce: "n",
    };
    const popup = {} as Window;
    let listen: Parameters<BrowserEnv["listen"]>[0] = () => {};
    let href = returnWith("https://perps.example/", outcome);
    const env: BrowserEnv = {
      open: () => popup,
      assign: () => {},
      href: () => href,
      replaceUrl: (url) => {
        href = url;
      },
      listen: (fn) => {
        listen = fn;
        return () => {};
      },
      every: () => () => {},
      coarsePointer: () => false,
      nonce: () => "n",
      storage: { get: () => "n", set: () => {}, remove: () => {} },
    };
    if (mode === "redirect") {
      expect(readCheckoutReturn(env)).toMatchObject({ deposit, amount: "31000000" });
      expect(href).toBe("https://perps.example/");
    } else {
      const result = openPackCheckout({ session: "s1", kasorUrl: "https://kasor.example", mode }, env);
      listen({
        origin: "https://kasor.example",
        source: popup,
        data: { ...outcome, type: MESSAGE_TYPE, event: "ended" },
      } as MessageEvent);
      expect(await result).toMatchObject({ deposit, amount: "31000000" });
    }
  },
);

it("clears all reserved return fields before a USDC sale or a sessionless close", () => {
  const old =
    "https://perps.example/deposit?keep=1&kasor_session=old&kasor_status=failed&kasor_amount=2&kasor_error=oops&kasor_deposit_mint=sol&kasor_deposit_amount=428100000&kasor_deposit_decimals=9&kasor_nonce=old#here";
  const sold = returnWith(old, { session: "new", status: "sold", amount: "31000000", nonce: "fresh" });
  expect(sold).toBe(
    "https://perps.example/deposit?keep=1&kasor_session=new&kasor_status=sold&kasor_amount=31000000&kasor_nonce=fresh#here",
  );
  expect(returnWith(old, { session: null, status: "closed", nonce: "fresh" })).toBe(
    "https://perps.example/deposit?keep=1&kasor_status=closed&kasor_nonce=fresh#here",
  );
});
