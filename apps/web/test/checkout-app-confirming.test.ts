import { expect, it, vi } from "vitest";
import { createCheckoutSessions, isApp } from "@/server/checkout/session";
import {
  ANA,
  CC_PAYER,
  current,
  delivered,
  FROG,
  ok,
  perps,
  publicWorld,
  purchase,
  SALE_1,
  sale,
} from "./helpers/checkout";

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

it.each([true, false])(
  "identifies a reported App sale (%s) on a fresh read after settlement",
  async (reported) => {
    const { depsOf, w } = publicWorld();
    const deps = depsOf();
    const { store } = deps;
    const app = { ...perps, depositToken: FROG };
    deps.apps = () => [app];
    const sessions = createCheckoutSessions(deps);
    const id = ok(await sessions.openApp(app, { returnUrl: perps.returnUrls[0] })).session.id;
    w.purchases.set("rip", purchase({ payment: "paid", card: delivered, delivered: true }));
    await sessions.bindPurchase(id, "rip", true, "pokemon_25");
    const row = () => store.get(id) ?? expect.fail();
    w.sales.set(SALE_1, sale({ signers: reported ? [ANA, CC_PAYER] : [ANA] }));
    if (reported) ok(await sessions.reportSold(await current(sessions, id), SALE_1));
    else {
      expect(
        store.issueSaleSwap(
          row(),
          {
            messageHash: "hash",
            validUntil: 1100n,
            inAmount: 31000000n,
            minOut: 31000000n,
            issuedAt: w.now,
            sale: { quoteExpiresAt: w.now / 1000 + 60, usdcOnly: true },
          },
          w.now,
        ),
      ).toBe(true);
      expect(store.saleSwapSent(row(), { signature: SALE_1, validUntil: 1100n, bytes: "AQ==" }, w.now)).toBe(
        true,
      );
      expect(
        store.soldAndSwapped(row(), { signature: SALE_1, amount: 31000000n, slot: 10n }, null, w.now),
      ).toBe(true);
    }
    deps.readSale = vi.fn(async () => undefined);
    const fresh = createCheckoutSessions(deps);
    const loaded = await current(fresh, id);
    expect(fresh.read(loaded)).toMatchObject({ saleReported: reported });
    expect(deps.readSale).not.toHaveBeenCalled();
    if (isApp(loaded)) expect(fresh.receipt(loaded)).not.toHaveProperty("saleReported");
  },
);
