import { expect, it } from "vitest";
import { createCheckoutSessions } from "@/server/checkout/session";
import { current, ok, perps, publicWorld, purchase } from "./helpers/checkout";

it("exposes the accepted payment on the App window's next read", async () => {
  const { depsOf, w } = publicWorld();
  const sessions = createCheckoutSessions(depsOf());
  const id = ok(await sessions.openApp(perps, { returnUrl: perps.returnUrls[0] })).session.id;
  w.purchases.set("rip", purchase({ payment: "accepted", hold: "used", signature: "pay" }));
  expect(await sessions.bindPurchase(id, "rip", true, "pokemon_25")).toBeUndefined();
  expect(sessions.read(await current(sessions, id))).toMatchObject({
    state: "opened",
    confirming: { code: "pokemon_25" },
  });
});

it("shows the end of an unsigned hold and permits another Pack once cancelled", async () => {
  const { depsOf, w } = publicWorld();
  const sessions = createCheckoutSessions(depsOf());
  const id = ok(await sessions.openApp(perps, { returnUrl: perps.returnUrls[0] })).session.id;
  const held = { ...purchase(), holdUntil: w.now + 120000 };
  w.purchases.set("rip", held);
  expect(await sessions.bindPurchase(id, "rip", true, "pokemon_25")).toBeUndefined();
  expect(sessions.read(await current(sessions, id)).confirming).toEqual({
    code: "pokemon_25",
    holdUntil: held.holdUntil,
  });
  w.purchases.set("next", purchase());
  expect(await sessions.bindPurchase(id, "next", true, "pokemon_25")).toMatchObject({
    code: "SESSION_HOLDS_A_PACK",
  });
  w.purchases.set("rip", purchase({ hold: "cancelled" }));
  expect(await sessions.bindPurchase(id, "next", true, "pokemon_25")).toBeUndefined();
});
