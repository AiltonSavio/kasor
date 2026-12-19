import { expect, it } from "vitest";
import { ripPayments } from "@/lib/checkoutRun/ripAttempt";
import { openCheckout } from "@/lib/checkoutRun/session";
import { walletPayments } from "@/lib/checkoutRun/walletPayments";
import { DECLINED } from "@/lib/rpcRetry";
import type { PurchaseView } from "@/server/purchases/service";
import { pack, paid, shelfPorts } from "./helpers/shelf-ports";

const NOW = 10 * 86_400_000;
const bought = (over: Partial<PurchaseView> = {}): PurchaseView => ({
  id: "p1",
  revision: 4,
  network: "devnet",
  wallet: "Ana",
  packType: "one",
  createdAt: NOW - 2 * 86_400_000,
  updatedAt: NOW - 2 * 86_400_000,
  payment: "paid",
  signature: "paid",
  chain: { seen: "finalized", error: false },
  locksWallet: false,
  overdue: true,
  stuck: { kind: "not-opened", tryUntil: 0, refundBy: 0 },
  ...over,
});
/** The token page with no checkout in its address, and what the wallet's purchase record says. */
function page(purchases: PurchaseView[] | undefined, initial?: Parameters<typeof shelfPorts>[0]) {
  const f = shelfPorts(initial);
  f.facts.payments = walletPayments(f.facts.wallet, purchases, NOW);
  const run = openCheckout(f.ports);
  run.subscribe(() => {});
  return { f, run, view: () => run.shelf(f.facts, f.io) };
}

it("shows Ana her paid, unopened Pack and offers no Rip for it on a page that names no checkout", async () => {
  const { f, view } = page([bought()]);

  expect(view().ripButton.disabled).toBe(true);
  expect(view().recovery).toMatchObject({ purchase: { id: "p1" } });
  await view().rip();
  await view().pay();
  expect(f.requests).toEqual([]);
  expect(f.log).toEqual([]);
});

it("still sells her another Pack once the first one no longer holds her wallet, and keeps showing the first", async () => {
  const { f, view } = page([bought({ packType: "two" })]);

  expect(view().ripButton.disabled).toBe(false);
  expect(view().recovery).toMatchObject({ purchase: { id: "p1" } });
  await view().rip();
  expect(f.log).toContain("sign payment pack");
});

it("sells her no other Pack while the first one holds her wallet", async () => {
  const { f, view } = page([
    bought({ packType: "two", locksWallet: true, overdue: false, stuck: undefined }),
  ]);

  expect(view().ripButton.disabled).toBe(true);
  await view().rip();
  expect(f.requests).toEqual([]);
});

it("holds a Rip until her purchase record has answered, then pays once", async () => {
  const { f, view } = page(undefined);

  await view().rip();
  expect(view().pending).toBe(true);
  expect(f.requests).toEqual([]);
  f.facts.payments = walletPayments("Ana", [], NOW);
  await view().sync();
  expect(f.log.filter((line) => line.startsWith("sign"))).toEqual(["sign payment pack"]);
});

it("drops a queued Rip when the record answers with a payment that stops it", async () => {
  const { f, view } = page(undefined);

  await view().rip();
  f.facts.payments = walletPayments("Ana", [bought()], NOW);
  await view().sync();
  expect(view().pending).toBe(false);
  expect(f.requests).toEqual([]);
});

it("ends a Rip queued before her record answered when the record stops its Pack, and leaves the page buyable", async () => {
  const { f, view } = page(undefined);
  const payments = ripPayments();
  f.io.payments = payments;
  const other = { ...pack, code: "two", name: "Two" };
  f.facts.packs = [pack, other];
  f.io.live = async () => ({ packs: [pack, other], balance: 25000000n });
  // The checkout a press opens offers every Pack on sale.
  const open = f.ports.server.open;
  f.ports.server.open = async (body) => {
    const answer = await open(body);
    return { ...answer, session: { ...answer.session, packs: ["one", "two"] } };
  };

  // Ana taps Rip on "one" before her record has answered; it says her payment for "one" is unresolved.
  await view().rip();
  expect(payments.current()).toMatchObject({ pack: { code: "one" } });
  f.facts.payments = walletPayments("Ana", [bought()], NOW);
  await view().sync();
  expect(payments.current()).toBeUndefined();
  expect(view().pending).toBe(false);
  expect(view().recovery).toMatchObject({ purchase: { id: "p1" } });
  expect(f.requests).toEqual([]);

  // Another Pack is still hers to buy: its payment goes to her wallet, which she declines this time.
  f.facts.code = "two";
  expect(view().blockedFor("two")).toBe(false);
  const rip = f.io.rip;
  f.io.rip = async (chosen) => {
    f.log.push(`asked ${chosen.code}`);
    throw new Error(DECLINED);
  };
  await view().rip();
  expect(f.log).toContain("asked two");
  expect(payments.current()).toBeUndefined();
  f.io.rip = rip;

  // Once the first payment resolves, Rip on its Pack pays.
  f.facts.code = "one";
  f.facts.payments = walletPayments("Ana", [bought({ resolution: "refunded" })], NOW);
  await view().sync();
  expect(view().ripButton.disabled).toBe(false);
  await view().rip();
  expect(f.log.filter((line) => line.startsWith("sign"))).toEqual(["sign payment pack"]);
  expect(payments.current()).toBeUndefined();
});

it("says so and reads again when her purchase record cannot be read: that is not nothing owed", async () => {
  const { f, view } = page(undefined);
  f.facts.paymentsFailed = true;

  await view().rip();
  expect(view().notice).toMatch(/can't read your payments/);
  expect(f.log).toEqual(["retry record"]);
  expect(f.requests).toEqual([]);
});

it("hands a paid, unopened checkout over to her purchase record, so the page can sell other Packs", async () => {
  const stuck = { ...paid, stuck: { kind: "not-opened" as const, tryUntil: 0, refundBy: 0 } };
  const { f, run, view } = page([bought()], stuck);

  await view().sync();
  expect(f.log).toEqual(["drop"]);
  expect(run.state().session).toBeUndefined();
  expect(view().recovery).toMatchObject({ purchase: { id: "p1" } });
  expect(view().ripButton.disabled).toBe(true);
});

it("keeps the checkout in the address while the record does not know its payment", async () => {
  const stuck = { ...paid, stuck: { kind: "not-opened" as const, tryUntil: 0, refundBy: 0 } };
  const { f, view } = page(undefined, stuck);

  await view().sync();
  expect(f.log).toEqual([]);
  expect(view().recovery).toMatchObject({ session: { id: "pack" } });
});

it("shows a refund recorded in the last day without holding Rip back", async () => {
  const refunded = bought({
    resolution: "refunded",
    resolutionSignature: "refund",
    stuck: { kind: "refunded", refund: "refund" },
    updatedAt: NOW - 3_600_000,
  });
  const { view } = page([refunded]);

  expect(view().ripButton.disabled).toBe(false);
  expect(view().recovery).toMatchObject({ purchase: { id: "p1", resolution: "refunded" } });
  expect(page([{ ...refunded, updatedAt: NOW - 2 * 86_400_000 }]).view().recovery).toBeUndefined();
});

it("gives Ben neither Ana's recovery nor her Check Pack on her checkout's address", async () => {
  const { f, view } = page([], paid);
  f.facts.wallet = "Ben";
  f.facts.payments = walletPayments("Ben", [], NOW);

  await view().sync();
  expect(f.log).toEqual(["drop"]);
  expect(view().recovery).toBeUndefined();
});

it("offers no Rip on the row of the Pack she paid for, and still offers the other rows, whichever Pack is selected", () => {
  const { view } = page([bought({ packType: "two" })]);

  expect(view().blockedFor("two")).toBe(true);
  expect(view().blockedFor("one")).toBe(false);
  expect(page([bought()]).view().blockedFor("two")).toBe(false);
});

it("shows every payment of hers that is unresolved, not only the first", () => {
  const { view } = page([bought(), bought({ id: "p2", packType: "two", signature: "paid two" })]);

  expect(view().recoveries.map((r) => r.purchase?.id)).toEqual(["p1", "p2"]);
});

it("shows the payment in the address once, from its own checkout, beside her other unresolved payment", async () => {
  const { view } = page(
    [
      bought({ overdue: false, stuck: undefined }),
      bought({ id: "p2", packType: "two", signature: "paid two" }),
    ],
    paid,
  );

  await view().sync();
  expect(view().recoveries.map((r) => r.session?.id ?? r.purchase?.id)).toEqual(["pack", "p2"]);
});
