import { expect, it } from "vitest";
import { ripPayments } from "@/lib/checkoutRun/ripAttempt";
import { openCheckout } from "@/lib/checkoutRun/session";
import { ripAction } from "@/lib/ripAction";
import { DECLINED } from "@/lib/rpcRetry";
import { opened, paid, shelfPorts } from "./helpers/shelf-ports";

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

it("blocks every other Pack's Rip from a press until its payment ends, read at the moment of a later press", async () => {
  const f = shelfPorts();
  f.ports.swapsLive = false;
  const payments = ripPayments();
  f.io.payments = payments;
  const run = openCheckout(f.ports);
  run.subscribe(() => {});
  const shown = run.shelf(f.facts, f.io);
  expect(shown.blockedFor("other")).toBe(false);
  expect(payments.current()).toBeUndefined();
  // Ana presses before her balance is read: the Rip waits for it, and its payment attempt holds the page meanwhile.
  await run.shelf({ ...f.facts, balance: undefined }, f.io).rip();
  expect(run.state().queued).toBeTruthy();
  expect(payments.current()).toMatchObject({ wallet: "Ana", pack: { code: "one" } });
  // Her wallet declines the payment: nothing holds the shelf any more.
  f.io.rip = async () => {
    throw new Error(DECLINED);
  };
  await run.shelf(f.facts, f.io).sync();
  expect(run.state().queued).toBeUndefined();
  expect(payments.current()).toBeUndefined();
  expect(run.shelf(f.facts, f.io).blockedFor("other")).toBe(false);
  expect(f.log.filter((x) => x.startsWith("sign"))).toEqual([]);
});

it("blocks every other Pack's Rip while the wallet is asked to pay", async () => {
  const f = shelfPorts();
  f.ports.swapsLive = false;
  const payments = ripPayments();
  f.io.payments = payments;
  const run = openCheckout(f.ports);
  const answer = Promise.withResolvers<void>();
  const rip = f.io.rip;
  let asked: unknown;
  f.io.rip = async (...args) => {
    asked = payments.current();
    await answer.promise;
    return rip(...args);
  };
  const press = run.shelf(f.facts, f.io).rip();
  await Promise.resolve();
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(asked).toMatchObject({ wallet: "Ana", pack: { code: "one" } });
  answer.resolve();
  await press;
  expect(f.log).toContain("sign payment pack");
  expect(payments.current()).toBeUndefined();
});

it.each([
  ["paid", paid],
  ["accepted and confirming", { ...opened, confirming: { code: "one" } }],
])("blocks every other Pack's Rip while the checkout holds a payment %s", async (_, held) => {
  const f = shelfPorts(held);
  const run = openCheckout(f.ports);
  run.subscribe(() => {});
  const shelf = () => run.shelf(f.facts, f.io);
  await shelf().sync();
  expect(shelf().paymentBlocked).toBe(true);
  expect(shelf().blockedFor("other")).toBe(true);
  expect(shelf().ripButton.disabled).toBe(true);
});

it("leaves an opened checkout's other Packs free and changes nothing by being read", async () => {
  const f = shelfPorts(opened);
  const run = openCheckout(f.ports);
  run.subscribe(() => {});
  await run.shelf(f.facts, f.io).sync();
  const requests = f.requests.length;
  const log = [...f.log];
  const state = run.state();
  const shelf = run.shelf(f.facts, f.io);
  expect(shelf.paymentBlocked).toBe(false);
  expect(shelf.blockedFor("other")).toBe(false);
  shelf.actionFor(50);
  expect(f.requests).toHaveLength(requests);
  expect(f.log).toEqual(log);
  expect(run.state()).toBe(state);
});
