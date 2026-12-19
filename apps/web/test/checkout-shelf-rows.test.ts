import { expect, it } from "vitest";
import { openCheckout } from "@/lib/checkoutRun/session";
import { ripAction } from "@/lib/ripAction";
import { shelfPorts } from "./helpers/shelf-ports";

// A layout that lists every Pack draws each one's Rip from these, while the selected Pack keeps the shelf's own Rip.

it("describes any Pack's Rip from the wallet's balance, as the selected Pack's own Rip is described", () => {
  const f = shelfPorts();
  f.ports.swapsLive = false;
  f.facts.balance = 93_050_000n;
  const shelf = openCheckout(f.ports).shelf(f.facts, f.io);
  const described = (price: number) =>
    ripAction({
      price,
      hasWallet: true,
      balance: 93_050_000n,
      leaving: false,
      starterOnItsWay: false,
      swaps: false,
    });
  expect(shelf.actionFor(25)).toEqual(described(25));
  expect(shelf.actionFor(25)).toMatchObject({ label: "Rip · $25", disabled: false, note: undefined });
  expect(shelf.actionFor(250)).toEqual(described(250));
  expect(shelf.actionFor(250)).toMatchObject({ label: "Need $156.95 more", disabled: true, note: "short" });
  expect(f.requests).toEqual([]);
  expect(f.log).toEqual([]);
});

it("offers a token for any Pack the wallet is short of where the shelf's own Rip would", () => {
  const f = shelfPorts();
  f.facts.balance = 93_050_000n;
  const shelf = openCheckout(f.ports).shelf(f.facts, f.io);
  expect(shelf.actionFor(250)).toMatchObject({ label: "Rip · $250", note: "short", offer: "other-token" });
  expect(shelf.actionFor(25)).toMatchObject({ label: "Rip · $25", note: undefined });
});

it("marks the hint under Rip as the balance's explanation only when that is what it says", () => {
  const f = shelfPorts();
  f.ports.swapsLive = false;
  const run = openCheckout(f.ports);
  const view = () => run.shelf(f.facts, f.io).ripButton;
  f.facts.balance = 10_000_000n;
  expect(view()).toMatchObject({ hint: expect.stringContaining("This pack costs $25"), balanceHint: true });
  f.facts.balance = 0n;
  f.facts.starterRefusal = "Starter funds are not available.";
  expect(view()).toMatchObject({ hint: expect.stringContaining("Starter funds"), balanceHint: false });
  f.facts.balance = 25_000_000n;
  expect(view()).toMatchObject({ hint: undefined, balanceHint: false });
});
