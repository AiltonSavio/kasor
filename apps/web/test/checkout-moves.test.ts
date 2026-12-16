import { expect, it, vi } from "vitest";
import { ABANDON_AFTER_MS, createCheckoutSessions, isApp } from "@/server/checkout/session";
import {
  ANA,
  delivered,
  FROG,
  ok,
  perps,
  publicWorld,
  purchase,
  current as refreshed,
  sale,
  SALE_1 as signature,
} from "./helpers/checkout";

const id = "a".repeat(32);
function checkout() {
  const { w, depsOf } = publicWorld();
  const deps = depsOf();
  const { store } = deps;
  const now = w.now;
  const opened = store.openPublic(
    { id, wallet: ANA, destination: FROG, source: "direct", packs: perps.packs, secretHash: "0".repeat(64) },
    now,
  );
  store.bind(opened, "purchase", null, now);
  w.purchases.set("purchase", purchase({ payment: "paid", card: delivered }));
  w.sales.set(signature, sale());
  const attempt = vi.fn(async () => "unknown" as const);
  const send = vi.fn(async () => {});
  deps.chain = { attempt, blockHeight: async () => 10n };
  deps.readSale = vi.fn(deps.readSale);
  deps.readSwap = vi.fn(deps.readSwap);
  deps.swaps = {
    balance: async () => 31n,
    issue: async () => {
      throw Error("unexpected issue");
    },
    send,
  };
  const sessions = createCheckoutSessions(deps);
  const current = () => refreshed(sessions, id);
  const report = async () => sessions.reportSold(await current(), signature);
  return { store, now, attempt, send, deps, current, sessions, report };
}
it("a read after refresh leaves a pending swap untouched and sends nothing", async () => {
  const { store, now, attempt, send, deps, current, sessions } = checkout();
  const row = () => store.get(id) ?? expect.fail("missing checkout");
  expect(store.end(row(), "sold", now, { signature, amount: 31n, slot: 10n })).toBe(true);
  expect(
    store.issueSwap(
      row(),
      { issuedAt: now, validUntil: 100n, messageHash: "hash", inAmount: 31n, minOut: 1n },
      now,
    ),
  ).toBe(true);
  expect(store.swapSent(row(), { signature: "swap", validUntil: 100n, bytes: "AQ==" }, now)).toBe(true);
  const refreshed = await current();
  expect(send).toHaveBeenCalledTimes(1);
  const before = row();
  expect(sessions.read(refreshed)).toMatchObject({ swapPending: "swap" });
  expect(row()).toEqual(before);
  expect(send).toHaveBeenCalledTimes(1);
  expect(attempt).toHaveBeenCalledTimes(1);
  expect(deps.readSale).not.toHaveBeenCalled();
  expect(deps.readSwap).not.toHaveBeenCalled();
});
it("two interleaved reports and a repeat confirm one sale amount", async () => {
  const { deps, report } = checkout();
  const answers = await Promise.all([report(), report()]);
  expect(deps.readSale).toHaveBeenCalledTimes(2);
  const repeat = await report();
  for (const result of [...answers, repeat])
    expect(ok(result).session).toMatchObject({ state: "sold", sale: { signature, amount: "31000000" } });
});

it("a retry cannot act on a secret rotated after authorization", async () => {
  const { sessions, store, now, current } = checkout();
  const first = await current();
  if (first.s.kind !== "public") throw Error("not public");
  expect(store.rotateSecret(first.s, "1".repeat(64), now)).toBe(true);
  expect(await sessions.keep(first)).toMatchObject({ code: "WRONG_SECRET" });
  expect((await current()).state).toBe("revealed");
});

const states = ["opened", "abandoned", "paid", "revealed", "kept", "sold"] as const;
it.each(states)("guards the public and App moves in %s", async (state) => {
  const { w, depsOf } = publicWorld();
  const sessions = createCheckoutSessions(depsOf());
  const pack = "pokemon_25";
  const app = async () => ok(await sessions.openApp(perps, { returnUrl: perps.returnUrls[0] })).session.id;
  const target = await app();
  w.purchases.set("waiting", purchase({ payment: "paid" }));
  expect(await sessions.bindPurchase(target, "waiting", true, pack)).toBeUndefined();
  const publicId = ok(await sessions.openPublic({ wallet: ANA, destination: FROG })).session.id;
  const appId = await app();
  const idle = state === "opened" || state === "abandoned";
  if (state === "abandoned") w.now += ABANDON_AFTER_MS + 1;
  for (const id of [publicId, appId]) {
    if (!idle) {
      w.purchases.set(id, purchase({ payment: "paid", card: state === "paid" ? null : delivered }));
      expect(await sessions.bindPurchase(id, id, true, pack)).toBeUndefined();
      const before = await refreshed(sessions, id);
      if (state === "kept") ok(await sessions.keep(before));
      if (state === "sold") {
        const sig = id === appId ? "6".repeat(88) : signature;
        w.sales.set(sig, sale());
        ok(await sessions.reportSold(before, sig));
      }
    }
    const found = await refreshed(sessions, id);
    expect(found.state).toBe(state);
    if (!idle) {
      expect(await sessions.beforeReserve(id, pack, ANA)).toMatchObject({
        code: state === "sold" || state === "kept" ? "SESSION_ENDED" : "SESSION_PAID",
      });
      w.purchases.set("next", purchase());
      expect(await sessions.bindPurchase(id, "next", true, pack)).toMatchObject({
        code: "SESSION_HOLDS_A_PACK",
      });
    }
    if (state !== "sold") {
      if (isApp(found)) {
        expect(await sessions.claim(found)).toMatchObject({ code: "NOT_SOLD", receipt: { state } });
        expect(await sessions.reportSwap(id, signature)).toMatchObject({ code: "NOT_SOLD" });
      } else {
        expect(await sessions.keepUsdc(found)).toMatchObject({ code: "NOT_SOLD" });
        expect(await sessions.swapQuote(found)).toMatchObject({ code: "NOT_SOLD" });
        expect(await sessions.sendSwap(found, "")).toMatchObject({ code: "NOT_SOLD" });
      }
    }
    if (id === publicId && state !== "revealed" && state !== "kept") {
      const code = state === "sold" ? "SESSION_ENDED" : "NOT_REVEALED";
      expect(await sessions.keep(found)).toMatchObject({ code });
      expect(await sessions.sellQuote(found)).toMatchObject({ code });
      expect(await sessions.sendSale(found, "")).toMatchObject({ code });
      expect(await sessions.reportSold(found, "7".repeat(88))).toMatchObject({ code });
    }
  }
  const moved = await sessions.continueInto(appId, target);
  if (idle) {
    expect(moved).toMatchObject({ session: { continuedIn: target } });
    expect(await sessions.beforeReserve(appId, pack, ANA)).toMatchObject({ code: "SESSION_ENDED" });
    expect(await sessions.beforeReserve(publicId, pack, ANA)).toBeUndefined();
    w.purchases.set("next", purchase());
    expect(await sessions.bindPurchase(publicId, "next", true, pack)).toBeUndefined();
  } else
    expect(moved).toMatchObject({
      code: state === "kept" || state === "sold" ? "SESSION_ENDED" : "SESSION_PAID",
    });
});

it("a report that sees its signature taken before reading the chain retries the same checkout", async () => {
  const { sessions, current, report, deps } = checkout();
  const before = await current();
  const sold = await report();
  expect(sold).toMatchObject({ session: { state: "sold" } });
  expect(await sessions.reportSold(before, signature)).toEqual(sold);
  expect(deps.readSale).toHaveBeenCalledTimes(1);
});

it("an App claim cannot retry under a replacement key", async () => {
  const { w, depsOf } = publicWorld();
  const deps = depsOf();
  let app = perps;
  const sessions = createCheckoutSessions({ ...deps, apps: () => [app] });
  const {
    session: { id },
  } = ok(await sessions.openApp(app, { returnUrl: app.returnUrls[0] }));
  w.purchases.set("paid", purchase({ payment: "paid", card: delivered }));
  expect(await sessions.bindPurchase(id, "paid", true, "pokemon_25")).toBeUndefined();
  w.sales.set(signature, sale());
  ok(await sessions.reportSold(await refreshed(sessions, id), signature));
  const first = await refreshed(sessions, id);
  if (!isApp(first)) throw Error("missing app");
  ok(await sessions.claim(first));
  app = { ...app, keyHash: "0".repeat(64) };
  expect(await sessions.claim(first)).toMatchObject({ code: "WRONG_KEY" });
});

it("distinguishes pending and refused moves with the same reason code", async () => {
  const { sessions, current, report, deps } = checkout();
  deps.readSale = async () => undefined;
  expect(await report()).toMatchObject({ outcome: "pending", code: "SALE_PENDING" });
  expect(await sessions.keep(await current())).toMatchObject({ outcome: "refused", code: "SALE_PENDING" });
});
