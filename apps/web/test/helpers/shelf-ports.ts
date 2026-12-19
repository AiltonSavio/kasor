import type { PublicSessionView } from "@/lib/checkout/session";
import type { ShelfFacts, ShelfPorts } from "@/lib/checkoutRun/shelf";
import type { Pack } from "@/lib/packs";
import { checkoutPorts, revealed } from "./checkout-ports";

export const pack: Pack = {
  code: "one",
  price: 25,
  name: "One",
  category: { id: "one", label: "One", order: 1, chip: "one" },
  buybackPct: 90,
  isPublic: true,
  tiers: [{ key: "common", odds: 1, stock: 10, from: 1, to: 2 }],
};
export const opened: PublicSessionView = { ...revealed, state: "opened", packs: ["one"], card: undefined };
export const paid: PublicSessionView = { ...opened, state: "paid", pack: { code: "one", signature: "paid" } };
export function shelfPorts(initial?: PublicSessionView) {
  const f = checkoutPorts(initial ?? opened);
  if (!initial) f.ports.cache.select(undefined);
  const { log } = f;
  const facts: ShelfFacts = {
    mint: "mint",
    code: "one",
    packs: [pack],
    balance: 25000000n,
    wallet: "Ana",
    hydrated: true,
    heldElsewhere: false,
    payments: { known: true, unresolved: [], refunded: [] },
    input: "unpaid",
  };
  let answered: (() => unknown) | undefined;
  const io: ShelfPorts = {
    connect() {
      log.push("connect");
    },
    requireWallet() {},
    async live() {
      return { packs: [pack], balance: facts.balance ?? 0n };
    },
    async retryBalance() {
      log.push("retry");
    },
    retryPayments() {
      log.push("retry record");
    },
    async input() {
      return facts.input ?? "unpaid";
    },
    async send() {
      log.push("send input");
      return "input";
    },
    show(due) {
      log.push(`sheet ${due}`);
    },
    resumeAt(id) {
      log.push(`address ${id}`);
    },
    drop() {
      log.push("drop");
    },
    resume(id, card) {
      log.push(`resume ${id} ${card}`);
    },
    begin(_, s, stage) {
      log.push(`begin ${stage ?? "pay"}`);
      return {
        setStage(next) {
          log.push(next);
        },
        fail() {
          log.push("fail");
        },
        expect() {},
        deliver(reveal) {
          log.push(`land ${s.id} ${reveal.card.address}`);
        },
      };
    },
    async rip(_, s, rip, guard, compose) {
      await guard.before();
      log.push(compose ? `sign composed payment ${s.id}` : `sign payment ${s.id}`);
      await answered?.();
      await guard.after();
      rip.setStage("confirming");
      return {
        card: {
          address: "otter",
          name: "Otter",
          imageUrl: undefined,
          rarity: undefined,
          insuredValue: undefined,
        },
        paymentSignature: "paid",
        purchaseId: "purchase",
        packType: "one",
        buyback: 31000000n,
        buybackEndsAt: undefined,
      };
    },
    save() {
      log.push("save");
    },
    async price() {
      return null;
    },
  };
  return {
    ...f,
    facts,
    io,
    /** Runs while the wallet holds the Pack payment's approval, before its answer is used. */
    whileApproving(work: () => unknown) {
      answered = work;
    },
  };
}
