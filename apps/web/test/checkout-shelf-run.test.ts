import { expect, it } from "vitest";
import { CHANGED } from "@/lib/checkout/payment";
import { TIMED_OUT } from "@/lib/checkoutRun/journey";
import { ripPayments } from "@/lib/checkoutRun/ripAttempt";
import { openCheckout } from "@/lib/checkoutRun/session";
import { PackStillOpening, UNCONFIRMED } from "@/lib/flow";
import { revealed } from "./helpers/checkout-ports";
import { opened, pack, paid, shelfPorts } from "./helpers/shelf-ports";

it("opens one direct checkout and delivers one paid Card on a double tap", async () => {
  const f = shelfPorts();
  const run = openCheckout(f.ports);
  const shelf = run.shelf(f.facts, f.io);
  await Promise.all([shelf.rip(), shelf.rip()]);
  expect(f.requests).toEqual([
    ["POST", "/api/checkout/sessions", { wallet: "Ana", destination: "mint", source: "direct" }],
    ["GET", "/api/checkout/sessions/pack"],
  ]);
  expect(f.log).toEqual([
    "address pack",
    "begin pay",
    "sign payment pack",
    "confirming",
    "save",
    "land pack otter",
    "refresh",
  ]);
});
it("resumes the paid Pack across reload and never pays again", async () => {
  const f = shelfPorts({ ...opened, confirming: { code: "one" } });
  const first = openCheckout(f.ports);
  const leave = first.subscribe(() => {});
  first.shelf(f.facts, f.io).sync();
  f.put(paid);
  first.shelf(f.facts, f.io).sync();
  leave();
  const run = openCheckout(f.ports);
  run.subscribe(() => {});
  const shelf = run.shelf(f.facts, f.io);
  shelf.sync();
  shelf.sync();
  await shelf.rip();
  f.put(revealed);
  await run.shelf(f.facts, f.io).sync();
  await run.shelf(f.facts, f.io).sync();
  expect(f.log).toEqual(["begin confirming", "opening", "begin opening", "save", "land pack otter"]);
  expect(f.requests).toEqual([]);
});

it("checks the community revision and the shortfall, then pays only from settled USDC", async () => {
  const f = shelfPorts();
  f.facts.community = { page: "frog", revision: 3, source: "button" };
  f.facts.balance = 12800000n;
  const run = openCheckout(f.ports);
  const view = () => run.shelf(f.facts, f.io);
  await view().rip();
  expect(f.log).toEqual(["address pack", "sheet 25000000"]);
  expect(await view().check(25000000n)).toBe(12800000n);
  await view().send(Uint8Array.of(1), 42n);
  f.facts.input = "pending";
  await view().rip();
  expect(view().notice).toContain("Checking your last swap");
  f.facts.input = "swapped";
  f.facts.balance = 25000000n;
  await view().sync();
  await view().rip();
  expect(f.requests).toEqual([
    ["POST", "/api/checkout/sessions", { wallet: "Ana", page: "frog", revision: 3, source: "button" }],
    ["GET", "/api/checkout/sessions/pack"],
    ["GET", "/api/checkout/sessions/pack"],
    ["GET", "/api/checkout/sessions/pack"],
  ]);
  expect(f.log.filter((x) => x.startsWith("sign") || x.startsWith("send"))).toEqual([
    "send input",
    "sign payment pack",
  ]);
});
it("answers the USDC held before approval, and refuses USDC that covers the Pack and a pending or settled input swap", async () => {
  const f = shelfPorts(opened);
  const run = openCheckout(f.ports);
  const shelf = run.shelf(f.facts, f.io);
  await expect(shelf.check(25000000n)).rejects.toThrow("balance changed");
  for (const input of ["swapped", "pending"] as const) {
    f.facts.input = input;
    await expect(shelf.check(25000000n)).rejects.toThrow("previous swap");
  }
  expect(f.log).toEqual(["read", "read", "read"]);
});
it("refuses the swap's check once the press's attempt has ended, before reading the wallet", async () => {
  const f = shelfPorts();
  const payments = ripPayments();
  // The page opens the sheet on the press's attempt, as the token page does.
  f.io = {
    ...f.io,
    payments,
    show(due) {
      const attempt = payments.current();
      if (attempt) attempt.sheet = { due };
    },
  };
  f.facts.balance = 12800000n;
  const run = openCheckout(f.ports);
  const view = () => run.shelf(f.facts, f.io);
  await view().rip();
  expect(payments.current()?.sheet).toEqual({ due: 25000000n });
  expect(await view().check(25000000n)).toBe(12800000n);
  const reads = f.log.length;
  payments.current()?.finish();
  await expect(view().check(25000000n)).rejects.toThrow(CHANGED);
  expect(f.log).toHaveLength(reads);
});
it.each(["kept", "sold", "revealed"] as const)("resumes a cached %s Card once", async (state) => {
  const f = shelfPorts({ ...revealed, state });
  const run = openCheckout(f.ports);
  await run.shelf(f.facts, f.io).sync();
  await run.shelf(f.facts, f.io).sync();
  expect(f.log).toEqual(["resume pack otter"]);
  expect(f.requests).toEqual([]);
});
it.each(["another tab", "another wallet", "no secret", "kept without a card"] as const)(
  "drops an address for %s before opening a fresh checkout",
  async (reason) => {
    const f = shelfPorts(reason === "kept without a card" ? { ...opened, state: "kept" } : opened);
    if (reason === "another tab") f.facts.heldElsewhere = true;
    if (reason === "another wallet") f.facts.wallet = "Ben";
    if (reason === "no secret") f.ports.cache.forgetSecret();
    const run = openCheckout(f.ports);
    await run.shelf(f.facts, f.io).sync();
    expect(f.log).toEqual(["drop"]);
    expect(run.state().session).toBeUndefined();
    f.facts.wallet = "Ana";
    f.facts.heldElsewhere = false;
    f.put(opened);
    await run.shelf(f.facts, f.io).rip();
    expect(f.requests[0]).toEqual([
      "POST",
      "/api/checkout/sessions",
      { wallet: "Ana", destination: "mint", source: "direct" },
    ]);
  },
);
it("closes a timed out wait and resumes delivery without a second payment", async () => {
  const f = shelfPorts(paid);
  const run = openCheckout(f.ports);
  run.subscribe(() => {});
  await run.shelf(f.facts, f.io).sync();
  f.advance(240000);
  expect(run.state().notice).toContain("still opening");
  run.shelf(f.facts, f.io).recovery?.check?.();
  expect(run.state().waitTimedOut).toBe(false);
  f.put(revealed);
  await run.shelf(f.facts, f.io).sync();
  expect(f.log).toEqual(["begin opening", "fail", "resume pack otter"]);
  expect(f.requests).toEqual([]);
});
it("queues the balance read and rechecks an unread answer once", async () => {
  const f = shelfPorts();
  const run = openCheckout(f.ports);
  const view = () => run.shelf(f.facts, f.io);
  f.facts.balance = undefined;
  await view().rip();
  expect(view().pending).toBe(true);
  f.facts.balanceFailed = true;
  await view().sync();
  await view().sync();
  expect(view().notice).toContain("can't read your USDC balance");
  expect(f.log).toEqual(["retry"]);
  expect(f.requests).toEqual([]);
});
it("reuses a failed checkout and checks price again before signing", async () => {
  const f = shelfPorts();
  const run = openCheckout(f.ports);
  const live = f.io.live;
  let reads = 0;
  f.io.live = async () => {
    const result = await live();
    if (++reads === 2) result.packs = result.packs.map((p) => ({ ...p, price: 26 }));
    return result;
  };
  await run.shelf(f.facts, f.io).rip();
  expect(run.state().notice).toContain("terms changed");
  expect(f.log).not.toContain("sign payment pack");
  await run.shelf(f.facts, f.io).rip();
  expect(f.log.filter((x) => x.startsWith("sign"))).toEqual(["sign payment pack"]);
  expect(f.requests).toEqual([
    ["POST", "/api/checkout/sessions", { wallet: "Ana", destination: "mint", source: "direct" }],
    ["GET", "/api/checkout/sessions/pack"],
    ["GET", "/api/checkout/sessions/pack"],
    ["GET", "/api/checkout/sessions/pack"],
  ]);
});
it("will not approve a payment on a stale sheet after dropping the checkout", async () => {
  const f = shelfPorts(opened);
  const run = openCheckout(f.ports);
  const sheet = run.shelf(f.facts, f.io);
  f.facts.heldElsewhere = true;
  await run.shelf(f.facts, f.io).sync();
  expect(await sheet.pay()).toBe(false);
  expect(f.requests).toEqual([]);
  expect(f.log).toEqual(["drop"]);
});
it("keeps an uncertain Pack payment in the wait across another tap", async () => {
  const f = shelfPorts();
  const run = openCheckout(f.ports);
  run.subscribe(() => {});
  const rip = f.io.rip;
  f.io.rip = async (...args) => {
    await rip(...args);
    throw new PackStillOpening("order", true);
  };
  await run.shelf(f.facts, f.io).rip();
  expect(run.state().stillOpening).toBe(true);
  f.put(opened);
  expect(run.shelf(f.facts, f.io).paymentBlocked).toBe(true);
  await run.shelf(f.facts, f.io).rip();
  f.put(paid);
  await run.shelf(f.facts, f.io).sync();
  f.put(revealed);
  await run.shelf(f.facts, f.io).sync();
  expect(f.log).toEqual([
    "address pack",
    "begin pay",
    "sign payment pack",
    "confirming",
    "fail",
    "refresh",
    "resume pack otter",
  ]);
});

it("closes the paid Pack's layer at its original deadline after leaving", async () => {
  const f = shelfPorts(paid);
  const run = openCheckout(f.ports);
  const leave = run.subscribe(() => {});
  await run.shelf(f.facts, f.io).sync();
  f.advance(60000);
  leave();
  f.advance(179999);
  expect(f.log).toEqual(["begin opening"]);
  f.advance(1);
  f.advance(240000);
  expect(f.log).toEqual(["begin opening", "fail"]);
});
it.each(["priced", "offline"])(
  "lands a delivered Pack after leaving during a %s buyback read",
  async (outcome) => {
    const f = shelfPorts(paid);
    const run = openCheckout(f.ports);
    const leave = run.subscribe(() => {});
    const price = Promise.withResolvers<Awaited<ReturnType<typeof f.io.price>>>();
    f.io.price = () => price.promise;
    await run.shelf(f.facts, f.io).sync();
    f.put(revealed);
    const landing = run.shelf(f.facts, f.io).sync();
    leave();
    f.advance(240000);
    if (outcome === "priced") price.resolve({ available: true, price: 31000000n, expiresAt: undefined });
    else price.reject(new Error("Offline"));
    await landing;
    expect(f.log).toEqual(["begin opening", "save", "land pack otter"]);
  },
);
it("finishes the signed rip after the shelf leaves", async () => {
  const f = shelfPorts();
  const run = openCheckout(f.ports);
  const leave = run.subscribe(() => {});
  const rip = f.io.rip;
  f.io.rip = async (...args) => {
    const result = await rip(...args);
    leave();
    f.advance(240000);
    return result;
  };
  await run.shelf(f.facts, f.io).rip();
  expect(f.log.slice(-3)).toEqual(["save", "land pack otter", "refresh"]);
});

it.each([
  ["opened", UNCONFIRMED],
  ["abandoned", TIMED_OUT],
] as const)("shows why a missing Pack's wait ended as %s without a rip layer", async (state, message) => {
  const f = shelfPorts(paid);
  f.facts.packs = [];
  const run = openCheckout(f.ports);
  run.subscribe(() => {});
  const shelf = () => run.shelf(f.facts, f.io);
  await shelf().sync();
  f.put({ ...opened, state });
  await shelf().sync();
  expect(shelf().notice).toBe(message);
  expect(f.log).toEqual(state === "abandoned" ? ["drop"] : []);
  f.advance(240000);
  expect(shelf().notice).toBe(message);
});

it("a paid Pack that cannot open now is not waited on, and nothing on the shelf calls it opening", async () => {
  const f = shelfPorts({ ...paid, stuck: { kind: "not-opened", tryUntil: 1, refundBy: 2 } });
  const run = openCheckout(f.ports);
  run.subscribe(() => {});
  const shelf = () => run.shelf(f.facts, f.io);
  await shelf().sync();
  await shelf().sync();
  expect(f.log).toEqual([]);
  expect(shelf().ripButton).toMatchObject({ disabled: true, hint: undefined });
  f.io.rip = async () => {
    throw new PackStillOpening("order");
  };
  await shelf().rip();
  expect(shelf().notice).toBeUndefined();
});

it("cancels a queued Rip even if the Player returns to the original Pack before the balance arrives", async () => {
  const f = shelfPorts();
  const run = openCheckout(f.ports);
  const other = { ...pack, code: "two" };
  const view = (code: string, balance?: bigint) =>
    run.shelf({ ...f.facts, packs: [pack, other], code, balance }, f.io);
  await view("one").rip();
  await view("two").sync();
  await view("one", 25000000n).sync();
  expect(f.requests).toEqual([]);
  expect(f.log).toEqual([]);
});
it("does not restore a cancelled Rip when a balance retry finishes", async () => {
  const f = shelfPorts();
  const run = openCheckout(f.ports);
  let release = () => {};
  f.io.retryBalance = () =>
    new Promise<void>((resolve) => {
      release = resolve;
    });
  const retry = run.shelf({ ...f.facts, balance: undefined, balanceFailed: true }, f.io).rip();
  await run.shelf({ ...f.facts, code: "two", balance: undefined }, f.io).sync();
  release();
  await retry;
  await run.shelf(f.facts, f.io).sync();
  expect(f.requests).toEqual([]);
  expect(f.log).toEqual([]);
});

it("gives only one swap approval to a Rip and never lets an old Close release the next Rip", () => {
  const payments = ripPayments();
  const first = payments.start(pack, "Ana");
  if (!first) throw Error("Expected a payment attempt");
  expect(first.approve()).toBe(true);
  expect(first.approve()).toBe(false);
  first.select();
  first.select(pack, "Ana");
  expect(first.canPay).toBe(false);
  expect(first.cancelled).toBe(false);
  first.close();
  expect(payments.start(pack, "Ana")).toBeUndefined();
  first.finish();
  first.close();
  const second = payments.start(pack, "Ana");
  if (!second) throw Error("Expected a fresh payment attempt");
  expect(second.controller).not.toBe(first.controller);
  first.close();
  expect(payments.current()).toBe(second);
  second.select({ ...pack, price: 50 }, "Ana");
  expect(second.cancelled).toBe(true);
  expect(payments.current()).toBeUndefined();
});

it("pays from USDC that a fresh read shows, and offers no second swap", async () => {
  const f = shelfPorts(opened);
  // Ana's $25 swap landed; the page still shows her balance from before it.
  f.facts.input = "swapped";
  f.facts.balance = 0n;
  f.io.live = async () => ({ packs: [pack], balance: 25000000n });
  const run = openCheckout(f.ports);
  await run.shelf(f.facts, f.io).rip();
  expect(f.log.filter((x) => x.startsWith("sheet"))).toEqual([]);
  expect(f.log).toContain("sign payment pack");
  expect(JSON.stringify(f.requests)).not.toContain("POST");
});

it("pays a Pack the wallet's USDC is short of when the payment carries its own swap", async () => {
  const f = shelfPorts(opened);
  // Ana holds $3 of the $25: one transaction swaps her token and pays the Pack.
  f.facts.balance = 3000000n;
  f.io.live = async () => ({ packs: [pack], balance: 3000000n });
  const run = openCheckout(f.ports);
  expect(await run.shelf(f.facts, f.io).pay(async (issued) => issued)).toBe(true);
  expect(f.log.filter((x) => x.startsWith("sheet"))).toEqual([]);
  expect(f.log).toContain("sign composed payment pack");
  expect(f.log).toContain("land pack otter");
});

it("still refuses a short wallet a payment with no swap in it", async () => {
  const f = shelfPorts(opened);
  f.facts.balance = 3000000n;
  f.io.live = async () => ({ packs: [pack], balance: 3000000n });
  const run = openCheckout(f.ports);
  expect(await run.shelf(f.facts, f.io).pay()).toBe(false);
  expect(f.log.filter((x) => x.startsWith("sign"))).toEqual([]);
});

it("drops a queued Rip when another wallet is connected before the balance arrives", async () => {
  const f = shelfPorts();
  const run = openCheckout(f.ports);
  const view = (wallet: string, balance?: bigint) => run.shelf({ ...f.facts, wallet, balance }, f.io);
  await view("Ana").rip();
  expect(view("Ana").pending).toBe(true);
  await view("Ben", 25000000n).sync();
  await view("Ben", 25000000n).sync();
  expect(view("Ben", 25000000n).pending).toBe(false);
  expect(f.requests).toEqual([]);
  expect(f.log).toEqual([]);
});

it("pays a Pack whose odds changed after Rip was pressed, without asking again", async () => {
  const f = shelfPorts();
  const run = openCheckout(f.ports);
  // Same code, price and stock: only the odds are different. The page shows them; the payment is not stopped.
  const changed = { ...pack, tiers: pack.tiers.map((tier) => ({ ...tier, odds: 0.2 })) };
  f.io.live = async () => ({ packs: [changed], balance: 25000000n });
  await run.shelf(f.facts, f.io).rip();
  expect(run.state().notice).toBeUndefined();
  expect(f.log).toContain("sign payment pack");
  expect(f.log).toContain("save");
});

it("drops the wallet's answer when the Pack's price changed while it was asked", async () => {
  const f = shelfPorts();
  f.io.payments = ripPayments();
  const run = openCheckout(f.ports);
  // The page's list refreshes while Ana's wallet shows the $25 payment: the Pack now costs $50.
  const changed = { ...pack, price: 50 };
  f.whileApproving(() => run.shelf({ ...f.facts, packs: [changed] }, f.io).sync());
  await run.shelf(f.facts, f.io).rip();
  expect(f.log).toContain("sign payment pack");
  expect(f.log).not.toContain("confirming");
  expect(f.log).not.toContain("save");
  expect(run.state().notice).toContain("changed");
});

it("drops the wallet's answer when another wallet was connected while it was asked", async () => {
  const f = shelfPorts();
  f.io.payments = ripPayments();
  const run = openCheckout(f.ports);
  f.whileApproving(() => run.shelf({ ...f.facts, wallet: "Ben" }, f.io).sync());
  await run.shelf(f.facts, f.io).rip();
  expect(f.log).not.toContain("confirming");
  expect(f.log).not.toContain("save");
});

it("drops the wallet's answer when a fresh read has another price, before the page shows it", async () => {
  const f = shelfPorts();
  f.io.payments = ripPayments();
  const run = openCheckout(f.ports);
  // Ana's tab was hidden behind her wallet app: the list it shows is the old one, and a fresh read is not.
  const changed = { ...pack, price: 50 };
  f.whileApproving(() => {
    f.io.live = async () => ({ packs: [changed], balance: 25000000n });
  });
  await run.shelf(f.facts, f.io).rip();
  expect(f.log).toContain("sign payment pack");
  expect(f.log).not.toContain("confirming");
  expect(run.state().notice).toContain("changed");
});

it("offers no swap on a first Rip when a fresh read shows USDC the page had not seen", async () => {
  const f = shelfPorts();
  // Ana swapped on another screen: this page still shows $0, and no swap was ever made from it.
  f.facts.balance = 0n;
  f.io.live = async () => ({ packs: [pack], balance: 25000000n });
  const run = openCheckout(f.ports);
  await run.shelf(f.facts, f.io).rip();
  expect(f.log.filter((x) => x.startsWith("sheet"))).toEqual([]);
  expect(f.log).toContain("sign payment pack");
});
it("releases only a server-confirmed refund and starts the next payment in a fresh checkout", async () => {
  const f = shelfPorts({ ...paid, stuck: { kind: "checking" } });
  const run = openCheckout(f.ports);
  run.subscribe(() => {});
  const shelf = () => run.shelf(f.facts, f.io);
  await shelf().sync();
  expect(shelf().ripButton.disabled).toBe(true);
  f.put({ ...paid, stuck: { kind: "not-opened", tryUntil: 1, refundBy: 2 } });
  await shelf().sync();
  expect(shelf().ripButton.disabled).toBe(true);
  f.put({ ...paid, stuck: { kind: "refunded", refund: "refund" } });
  await shelf().sync();
  expect(shelf().id).toBeUndefined();
  expect(shelf().ripButton.disabled).toBe(false);
  f.put(opened);
  await shelf().rip();
  expect(f.requests[0]).toMatchObject(["POST", "/api/checkout/sessions", expect.anything()]);
});
it("keeps the refund receipt for its wallet until another wallet connects", async () => {
  const f = shelfPorts({ ...paid, stuck: { kind: "refunded", refund: "refund" } });
  f.facts.wallet = undefined;
  const run = openCheckout(f.ports);
  run.subscribe(() => {});
  const shelf = () => run.shelf(f.facts, f.io);
  await shelf().sync();
  await shelf().sync();
  expect(shelf().recovery).toBeUndefined();
  f.facts.wallet = "Ana";
  await shelf().sync();
  expect(shelf().recovery?.session?.stuck?.kind).toBe("refunded");
  f.facts.wallet = undefined;
  await shelf().sync();
  expect(shelf().recovery).toBeUndefined();
  f.facts.wallet = "Ana";
  expect(shelf().recovery?.session?.stuck?.kind).toBe("refunded");
  f.facts.wallet = "Ben";
  expect(shelf().recovery).toBeUndefined();
  await shelf().sync();
  f.facts.wallet = "Ana";
  await shelf().sync();
  expect(shelf().recovery).toBeUndefined();
});
it("lets Rip pay again, unpromised, once the server no longer holds an uncertain payment", async () => {
  const f = shelfPorts();
  const run = openCheckout(f.ports);
  run.subscribe(() => {});
  const shelf = () => run.shelf(f.facts, f.io);
  const rip = f.io.rip;
  f.io.rip = async (...args) => {
    await rip(...args);
    throw new PackStillOpening("order");
  };
  await shelf().rip();
  expect(run.state().stillOpening).toBe(true);
  // Accepted and unconfirmed, or its read not in yet: the shelf stays held.
  f.put({ ...opened, confirming: { code: "one" } });
  await shelf().sync();
  expect(shelf().paymentBlocked).toBe(true);
  f.facts.loading = true;
  f.put(opened);
  await shelf().sync();
  expect(shelf().paymentBlocked).toBe(true);
  f.facts.loading = false;
  // The server's own word that the payment failed, expired or was never sent.
  await shelf().sync();
  expect(run.state().stillOpening).toBe(false);
  expect(shelf()).toMatchObject({ paymentBlocked: false, recovery: undefined, notice: UNCONFIRMED });
  expect(shelf().ripButton.disabled).toBe(false);
  f.io.rip = rip;
  await shelf().rip();
  expect(f.log.filter((x) => x.startsWith("sign"))).toEqual(["sign payment pack", "sign payment pack"]);
});
it("keeps an uncertain payment held on the read it gave up on, and lets go on a later unpaid read", async () => {
  const f = shelfPorts();
  const run = openCheckout(f.ports);
  run.subscribe(() => {});
  const shelf = () => run.shelf(f.facts, f.io);
  f.io.rip = async (_, __, ___, guard) => {
    await guard.before();
    await guard.after();
    throw new PackStillOpening("order");
  };
  await shelf().rip();
  expect(run.state().session).toBe(opened);
  await shelf().sync();
  expect(run.state().stillOpening).toBe(true);
  expect(shelf().paymentBlocked).toBe(true);
  f.put({ ...opened });
  await shelf().sync();
  expect(shelf().paymentBlocked).toBe(false);
});
it.each([
  ["paid", paid],
  ["accepted", { ...opened, confirming: { code: "one" } }],
] as const)("offers Check Pack when the Rip's own follow gives up on a Pack %s", async (_, held) => {
  const f = shelfPorts();
  const run = openCheckout(f.ports);
  run.subscribe(() => {});
  const shelf = () => run.shelf(f.facts, f.io);
  const rip = f.io.rip;
  f.io.rip = async (...args) => {
    await rip(...args);
    throw new PackStillOpening("order");
  };
  await shelf().rip();
  f.put(held);
  await shelf().sync();
  expect(shelf().paymentBlocked).toBe(true);
  expect(shelf().recovery?.check).toBeDefined();
  shelf().recovery?.check?.();
  await shelf().sync();
  expect(f.log.at(-1)).toBe(`begin ${held.state === "paid" ? "opening" : "confirming"}`);
  expect(shelf().paymentBlocked).toBe(true);
  expect(shelf().recovery?.check).toBeUndefined();
  f.put(revealed);
  await shelf().sync();
  expect(f.log.filter((x) => x.startsWith("sign"))).toEqual(["sign payment pack"]);
});
