import { createHash } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { CheckoutApp } from "@/server/checkout/apps";
import { createCheckoutRoutes } from "@/server/checkout/routes";
import { BUYBACK_PAYERS } from "@/server/checkout/runtime";
import { saleFromTransaction } from "@/server/checkout/sale";
import { openCheckoutStore } from "@/server/checkout/store";
import { checkDelivery } from "@/server/purchases/delivery";
import { checkPackMessage, signaturesVerify } from "@/server/purchases/packTx";
import { PACK_TEMPLATES } from "@/server/purchases/runtime";
import mainnet from "./fixtures/mainnet-pack-cycles.json";

const bytes = (base64: string) => new Uint8Array(Buffer.from(base64, "base64"));
/** Each of the three paid 50 USDC: the gacha wallet's USDC rose by 50,000,000 in every payment's token balances. */
const PRICE = 50_000_000;

describe("three real mainnet pack payments", () => {
  it.each(mainnet.cycles)("pass the pack check for $memo", async (cycle) => {
    const raw = bytes(cycle.open.transaction);
    expect(signaturesVerify(raw)).toBe(true);
    const checked = await checkPackMessage(raw, PACK_TEMPLATES.mainnet, {
      player: cycle.wallet,
      price: PRICE,
    });
    expect(checked).toMatchObject({
      ok: true,
      memo: cycle.memo,
      signature: cycle.open.signature,
      destination: "D9CEogjHA6CpS12F8St9zpSco7pQKJB5uR1RqDsuzQZk",
      mint: "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
      player: cycle.wallet,
      playerSigned: true,
    });
  });
});

describe("a pack bought through a partner", () => {
  it("passes the pack check: a partner's memo carries its own prefix (here jupiter-)", async () => {
    const pack = mainnet.partnerOpen;
    const checked = await checkPackMessage(bytes(pack.transaction), PACK_TEMPLATES.mainnet, {
      player: pack.wallet,
      price: 25_000_000,
    });
    expect(checked).toMatchObject({ ok: true, memo: pack.memo, signature: pack.signature });
  });
});

describe("the same three packs' deliveries", () => {
  it.each(mainnet.cycles)("pass the delivery check for $memo: a Core transfer to the Player", (cycle) => {
    const expected = {
      memo: cycle.memo,
      card: cycle.card,
      wallet: cycle.wallet,
      feePayer: PACK_TEMPLATES.mainnet.feePayer,
    };
    expect(checkDelivery(cycle.send.tx, expected)).toEqual({ ok: true, slot: cycle.send.tx.slot });
  });

  it("refuses a delivery for another pack, another Card or another Player", () => {
    const [a, b] = mainnet.cycles as [(typeof mainnet.cycles)[number], (typeof mainnet.cycles)[number]];
    const own = { memo: a.memo, card: a.card, wallet: a.wallet, feePayer: PACK_TEMPLATES.mainnet.feePayer };
    expect(checkDelivery(a.send.tx, { ...own, memo: b.memo })).toMatchObject({
      ok: false,
      reason: expect.stringMatching(/memo/),
    });
    expect(checkDelivery(a.send.tx, { ...own, card: b.card })).toMatchObject({
      ok: false,
      reason: expect.stringMatching(/another Card/),
    });
    expect(checkDelivery(a.send.tx, { ...own, wallet: b.wallet })).toMatchObject({
      ok: false,
      reason: expect.stringMatching(/new owner/),
    });
  });
});

const KEY = "ck_test_7f3a9c1e5b2d4f6a8c0e1b3d5f7a9c1e";
const app: CheckoutApp = {
  id: "ben-perps",
  name: "Ben's Perps",
  returnUrls: ["https://perps.example/deposit"],
  theme: { accent: "#7c5cff", background: "#0b0b12", text: "#f4f4f8" },
  packs: ["pokemon_50"],
  alwaysSell: false,
  keyHash: createHash("sha256").update(KEY).digest("hex"),
};
/** What each Player was paid, read from the buyback's token balances: the gacha wallet's USDC fell by the same. */
const SOLD_FOR: Record<string, string> = {
  "cc-311784ff-a2b4-4ea6-af91-fc0c872e8b39": "27900000",
  "cc-5f051b98-9514-4626-9ba4-7141287db2a4": "61380000",
  "cc-c0480f51-1104-476a-8a77-cb77b9e8ba7b": "26350000",
};

describe("mainnet's other delivery shapes", () => {
  it.each(mainnet.otherDeliveries)("pass the delivery check for a $kind Card", (send) => {
    const expected = {
      memo: send.memo,
      card: send.card,
      wallet: send.wallet,
      feePayer: PACK_TEMPLATES.mainnet.feePayer,
    };
    expect(checkDelivery(send.tx, expected)).toEqual({ ok: true, slot: send.tx.slot });
  });
});

describe("the same three Cards sold back", () => {
  const dirs: string[] = [];
  afterEach(() => {
    for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
  });

  /** A mainnet checkout whose pack revealed this cycle's Card to its Player, opened a minute before the buyback. */
  async function soldWith(cycle: (typeof mainnet.cycles)[number], payers = BUYBACK_PAYERS.mainnet) {
    const dir = mkdtempSync(join(tmpdir(), "mainnet-sale-"));
    dirs.push(dir);
    const signature = cycle.buyback.signature;
    const routes = createCheckoutRoutes({
      network: "mainnet",
      apps: () => [app],
      store: openCheckoutStore({ file: join(dir, "checkout.sqlite"), network: "mainnet" }),
      now: () => (cycle.buyback.tx.blockTime - 60) * 1000,
      newId: () => "a".repeat(32),
      purchaseOf: async () => ({
        wallet: cycle.wallet,
        packType: "pokemon_50",
        price: 50_000_000n,
        payment: "paid",
        signature: cycle.open.signature,
        card: { address: cycle.card, name: "A Card", imageUrl: "https://img.test/c.png" },
      }),
      purchaseWithCard: async () => undefined,
      readSale: async (asked) =>
        asked === signature
          ? saleFromTransaction(cycle.buyback.tx, PACK_TEMPLATES.mainnet.usdcMint)
          : undefined,
      readSwap: async () => undefined,
      depositQuote: () => undefined,
      buybackPayers: payers,
    });
    const call = async (path: string, body: unknown, key?: string) => {
      const headers: Record<string, string> = { "content-type": "application/json" };
      if (key) headers.authorization = `Bearer ${key}`;
      const response = await routes.handle(
        new Request(`https://kasor.test${path}`, { method: "POST", headers, body: JSON.stringify(body) }),
      );
      return { status: response.status, body: (await response.json()) as Record<string, unknown> };
    };
    const opened = await call("/api/checkout/sessions", { app: app.id, returnUrl: app.returnUrls[0] }, KEY);
    expect(opened.status).toBe(201);
    const id = (opened.body.session as { id: string }).id;
    expect(await routes.beforeReserve(id, "pokemon_50", cycle.wallet)).toBeUndefined();
    expect(await routes.bindPurchase(id, "p1", true, "pokemon_50")).toBeUndefined();
    return call(`/api/checkout/sessions/${id}/sold`, { signature });
  }

  it.each(mainnet.cycles)(
    "pass the sale check for $memo: the buyback payer co-signs and pays",
    async (cycle) => {
      const reply = await soldWith(cycle);
      expect(reply.status).toBe(200);
      expect(reply.body.session).toMatchObject({
        state: "sold",
        sale: { signature: cycle.buyback.signature, amount: SOLD_FOR[cycle.memo] },
      });
    },
  );

  it("refuses the same buyback when the payer is not the one named for mainnet", async () => {
    const [first] = mainnet.cycles as [(typeof mainnet.cycles)[number]];
    const reply = await soldWith(first, [PACK_TEMPLATES.devnet.feePayer]);
    expect(reply).toMatchObject({ status: 400, body: { code: "SALE_NOT_FROM_BUYBACK" } });
  });
});
