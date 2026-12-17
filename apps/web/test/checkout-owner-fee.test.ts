import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { feeOf, owedOf, PACK_FEE_BPS, PAGE_OWNER_SHARE_BPS } from "@/server/checkout/fees";
import { recordReply } from "@/server/checkout/record";
import { type CheckoutPurchase, createCheckoutRoutes, type OwnerRipRecord } from "@/server/checkout/routes";
import { openCheckoutStore } from "@/server/checkout/store";
import { report } from "@/server/tokenPack/report";
import { loadFixture, backup as snapshot } from "./helpers/recordBackups";

// Ben published a page for FROG. Ana opens it and rips a $25 Pack: Ben is owed $0.125 for the rip and another
// $0.125 once Ana sells the Card, half of each half of the Pack Fee Kasor is paid, recorded with the reservation and
// paid by hand from the operator's record.
const T0 = 1_800_000_000_000;
const ANA = "8xAnA1111111111111111111111111111111111111";
const BEN = "9xBen2222222222222222222222222222222222222";
const CARLA = "7xCar4444444444444444444444444444444444444";
const FROG = "FroG333333333333333333333333333333333333pump";
const PAGE = "c".repeat(32);
const KEY = "the operator".repeat(2);

let dir: string;
let file: string;
let purchases: Map<string, CheckoutPurchase>;
let owner: string | undefined;
/** Whether the page's owner still controls its token, as the claim rule reads it at each reservation. */
let controls: boolean;
let ids: number;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "checkout-owner-fee-"));
  file = join(dir, "checkout.sqlite");
  purchases = new Map();
  owner = BEN;
  controls = true;
  ids = 0;
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const purchase = (over: Partial<CheckoutPurchase> = {}): CheckoutPurchase => ({
  wallet: ANA,
  packType: "pokemon_25",
  price: 25_000_000n,
  payment: "unsigned",
  hold: "live",
  signature: null,
  card: null,
  ...over,
});
const paid = (over: Partial<CheckoutPurchase> = {}) =>
  purchase({ payment: "paid", hold: "used", signature: "Pay", delivered: true, createdAt: T0, ...over });

function world(pack = "pokemon_25") {
  const store = openCheckoutStore({ file, network: "devnet" });
  const routes = createCheckoutRoutes({
    network: "devnet",
    apps: () => [],
    store,
    now: () => T0,
    newId: () => (++ids).toString(16).padStart(32, "0"),
    purchaseOf: async (id) => purchases.get(id),
    purchaseWithCard: async () => undefined,
    readSale: async () => undefined,
    readSwap: async () => undefined,
    depositQuote: () => undefined,
    buybackPayers: ["A4ahkivAG4NoZAE8Sy4qv8nn2DU9yoXRQcttuCeGtTJv"],
    packsOnSale: async () => [pack, "pokemon_50"],
    chain: { attempt: async () => "unknown", blockHeight: async () => 1_000n },
    published: (id) => (owner && id === PAGE ? { revision: 3, mint: FROG, packs: [pack] } : undefined),
    owedOwner: async (id) => (id === PAGE && controls ? owner : undefined),
  });
  const open = async (body: Record<string, unknown>) => {
    const response = await routes.handle(
      new Request("https://kasor.test/api/checkout/sessions", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ wallet: ANA, ...body }),
      }),
    );
    const reply = (await response.json()) as { code?: string; session: { id: string } };
    expect([response.status, reply.code]).toEqual([201, undefined]);
    return String(reply.session.id);
  };
  const rip = async (session: string, purchaseId: string, wallet = ANA) => {
    expect(await routes.beforeReserve(session, pack, wallet)).toBeUndefined();
    purchases.set(purchaseId, purchase({ wallet, packType: pack }));
    expect(await routes.bindPurchase(session, purchaseId, true, pack)).toBeUndefined();
    purchases.set(purchaseId, paid({ wallet, packType: pack }));
  };
  /** The session's Card sold through the checkout, as the store records it once the sale is read from the chain. */
  const sell = (session: string) => {
    const s = store.get(session);
    if (!s) throw new Error("no session");
    const signature = `${"5".repeat(86)}${(++ids).toString().padStart(2, "1")}`;
    expect(store.end(s, "sold", T0, { signature, amount: 21_000_000n, slot: 700n })).toBe(true);
    return signature;
  };
  const ripAndSell = async (session: string, purchaseId: string) => {
    await rip(session, purchaseId);
    return sell(session);
  };
  const fromPage = (source: "page" | "button" = "page") => open({ page: PAGE, source, revision: 3 });
  return { store, routes, open, rip, sell, ripAndSell, fromPage };
}

describe("the share of the Pack Fee", () => {
  it("is half the 2% fee, owed in two exact parts: $0.125 for the rip and $0.125 for the sale of a $25 Pack", () => {
    const fee = feeOf(25_000_000n, PACK_FEE_BPS, PAGE_OWNER_SHARE_BPS);
    expect(fee).toEqual({ packFee: 500_000n, share: 250_000n, atRip: 125_000n, atSale: 125_000n });
    expect(owedOf(fee, false)).toBe(125_000n);
    expect(owedOf(fee, true)).toBe(250_000n);
    expect(feeOf(99_990_000n, PACK_FEE_BPS, PAGE_OWNER_SHARE_BPS)).toEqual({
      packFee: 1_999_800n,
      share: 999_900n,
      atRip: 499_950n,
      atSale: 499_950n,
    });
  });

  it("never owes more than the whole share: an odd base unit goes to the sale's part", () => {
    const fee = feeOf(100n, PACK_FEE_BPS, PAGE_OWNER_SHARE_BPS);
    expect(fee).toEqual({ packFee: 2n, share: 1n, atRip: 0n, atSale: 1n });
    expect(owedOf(fee, true)).toBe(fee.share);
    expect(feeOf(1n, PACK_FEE_BPS, PAGE_OWNER_SHARE_BPS)).toMatchObject({ packFee: 0n, share: 0n });
  });
});

describe("a paid rip opened from a published token page", () => {
  it("records $0.125 at the rip and $0.125 at the sale of a $25 Pack from one of our machines, as each half is paid", async () => {
    const { routes, rip, sell, fromPage } = world("yu07w_vortex_25");
    const session = await fromPage();
    await rip(session, "vortex");
    expect((await routes.ownerRecord(BEN)).map((r) => [r.pack, r.packFee, r.share])).toEqual([
      ["yu07w_vortex_25", "500000", "125000"],
    ]);
    sell(session);
    expect((await routes.ownerRecord(BEN)).map((r) => [r.pack, r.packFee, r.share])).toEqual([
      ["yu07w_vortex_25", "500000", "250000"],
    ]);
  });

  it("owes the page's owner $0.25 on a $25 Pack whose Card is sold, from the page or from its button", async () => {
    const { routes, ripAndSell, fromPage } = world();
    const sale = await ripAndSell(await fromPage("page"), "p1");
    await ripAndSell(await fromPage("button"), "p2");
    const record = await routes.ownerRecord();
    expect(record).toHaveLength(2);
    expect(record.map((r) => r.source).sort()).toEqual(["button", "page"]);
    for (const r of record)
      expect(r).toMatchObject({
        owner: BEN,
        page: PAGE,
        wallet: ANA,
        pack: "pokemon_25",
        price: "25000000",
        packFeeBps: 200,
        packFee: "500000",
        share: "250000",
        paymentSignature: "Pay",
      });
    expect(record.find((r) => r.purchase === "p1")?.saleSignature).toBe(sale);
    expect(await routes.ownerRecord(CARLA)).toEqual([]);
    expect(await routes.record()).toEqual([]);
  });

  it("owes $0.125 for the rip while the Card is held or kept, and the other $0.125 once it is sold", async () => {
    const { store, routes, rip, sell, fromPage } = world();
    const held = await fromPage();
    await rip(held, "p1");
    expect(await routes.ownerRecord()).toMatchObject([
      { purchase: "p1", share: "125000", saleSignature: null },
    ]);
    const kept = await fromPage();
    await rip(kept, "p2");
    const s = store.get(kept);
    if (!s) throw new Error("no session");
    expect(store.end(s, "kept", T0)).toBe(true);
    const sale = sell(held);
    expect((await routes.ownerRecord()).map((r) => [r.purchase, r.share, r.saleSignature]).sort()).toEqual([
      ["p1", "250000", sale],
      ["p2", "125000", null],
    ]);
  });

  it("owes an app the same two parts for a rip through its checkout", async () => {
    const { store, routes } = world();
    const app = store.open(
      {
        id: "a".repeat(32),
        app: "ben-perps",
        reference: null,
        returnUrl: "https://perps.example/deposit",
        packs: ["pokemon_25"],
        depositToken: null,
        look: null,
      },
      T0,
    );
    expect(store.bind(app, "app-rip", { packFeeBps: 200 }, T0)).toBe(true);
    purchases.set("app-rip", paid());
    expect((await routes.record()).map((r) => [r.app, r.share])).toEqual([["ben-perps", "125000"]]);
    const bound = store.get(app.id);
    if (!bound) throw new Error("no session");
    expect(
      store.end(bound, "sold", T0, { signature: `${"7".repeat(87)}1`, amount: 21_000_000n, slot: 700n }),
    ).toBe(true);
    expect((await routes.record()).map((r) => [r.app, r.share])).toEqual([["ben-perps", "250000"]]);
  });

  it("owes nothing until the payment is proven and the Card delivered, and nothing for a refunded pack", async () => {
    const { routes, sell, fromPage } = world();
    const id = await fromPage();
    expect(await routes.beforeReserve(id, "pokemon_25", ANA)).toBeUndefined();
    purchases.set("p1", purchase());
    expect(await routes.bindPurchase(id, "p1", true, "pokemon_25")).toBeUndefined();
    expect(await routes.ownerRecord()).toEqual([]);
    const candidate = {
      address: "97nxKhmvVzGKsUR9EyknyY97DmfQ4JHbRamdVHxqeHcf",
      name: "Pikachu",
      imageUrl: null,
    };
    purchases.set("p1", purchase({ payment: "accepted", hold: "used", card: candidate }));
    expect(await routes.ownerRecord()).toEqual([]);
    purchases.set("p1", paid({ delivered: false }));
    expect(await routes.ownerRecord()).toEqual([]);
    sell(id);
    expect(await routes.ownerRecord()).toEqual([]);
    purchases.set("p1", paid());
    expect(await routes.ownerRecord()).toHaveLength(1);
  });

  it("owes each pack's owner at its reservation: a replaced pack paid late its rip, the sold pack both parts", async () => {
    const { routes, sell, fromPage } = world();
    const id = await fromPage();
    expect(await routes.beforeReserve(id, "pokemon_25", ANA)).toBeUndefined();
    purchases.set("p1", purchase());
    expect(await routes.bindPurchase(id, "p1", true, "pokemon_25")).toBeUndefined();
    purchases.set("p1", purchase({ payment: "expired" }));
    owner = CARLA;
    expect(await routes.beforeReserve(id, "pokemon_25", ANA)).toBeUndefined();
    purchases.set("p2", purchase());
    expect(await routes.bindPurchase(id, "p2", true, "pokemon_25")).toBeUndefined();
    purchases.set("p1", paid());
    purchases.set("p2", paid());
    sell(id);
    expect((await routes.ownerRecord()).map((r) => [r.purchase, r.owner, r.share]).sort()).toEqual([
      ["p1", BEN, "125000"],
      ["p2", CARLA, "250000"],
    ]);
    // The late Pack's Card is Ana's to hold: only the session's own Pack was sold through it.
    expect((await routes.ownerRecord()).map((r) => [r.purchase, r.state]).sort()).toEqual([
      ["p1", "paid"],
      ["p2", "sold"],
    ]);
  });

  it("owes nobody when the token has no published page", async () => {
    const { routes, ripAndSell, open } = world();
    owner = undefined;
    await ripAndSell(await open({ destination: FROG, source: "direct" }), "p1");
    expect(await routes.ownerRecord()).toEqual([]);
  });

  it("keeps owing the owner at the reservation after the page is unpublished or taken over", async () => {
    const { routes, ripAndSell, fromPage } = world();
    await ripAndSell(await fromPage(), "p1");
    owner = CARLA;
    await ripAndSell(await fromPage(), "p2");
    owner = undefined;
    const record = await routes.ownerRecord();
    expect(record.map((r) => [r.owner, r.share]).sort()).toEqual([
      [CARLA, "250000"],
      [BEN, "250000"],
    ]);
    expect((await routes.ownerRecord(BEN)).map((r) => r.owner)).toEqual([BEN]);
  });

  it("owes the owner only while they control the token: a pack reserved after they lose it owes nobody", async () => {
    const { routes, ripAndSell, fromPage } = world();
    await ripAndSell(await fromPage(), "p1");
    controls = false;
    await ripAndSell(await fromPage(), "p2");
    expect((await routes.ownerRecord()).map((r) => [r.purchase, r.owner, r.share])).toEqual([
      ["p1", BEN, "250000"],
    ]);
  });

  it("is refused by the file when a session with no page, or an App's, names an owner", async () => {
    const { store, open } = world();
    owner = undefined;
    const direct = store.get(await open({ destination: FROG, source: "direct" }));
    if (!direct) throw new Error("no session");
    expect(() => store.bind(direct, "p1", { packFeeBps: 200, owner: BEN }, T0)).toThrow(/CHECK/);
    expect(() => store.bind(direct, "p1", { packFeeBps: 200 }, T0)).toThrow(/CHECK/);
    const app = store.open(
      {
        id: "a".repeat(32),
        app: "ben-perps",
        reference: null,
        returnUrl: "https://perps.example/deposit",
        packs: ["pokemon_25"],
        depositToken: null,
        look: null,
      },
      T0,
    );
    expect(() => store.bind(app, "p2", { packFeeBps: 200, owner: BEN }, T0)).toThrow(/CHECK/);
    expect(store.bind(app, "p2", { packFeeBps: 200 }, T0)).toBe(true);
  });
});

describe("the operator's record of what page owners are owed", () => {
  const row = (who: string, page: string, openedAt: string, share: string): OwnerRipRecord => ({
    owner: who,
    page,
    source: "page",
    session: `${page}-${openedAt}`,
    purchase: `p-${page}-${openedAt}`,
    // Opened the evening before: the record dates a pack by its reservation, as the owner's report does.
    openedAt: Date.parse(openedAt) - 86_400_000,
    reservedAt: Date.parse(openedAt),
    wallet: ANA,
    pack: "pokemon_25",
    price: "25000000",
    paymentSignature: "sig",
    card: null,
    saleSignature: "sale",
    packFeeBps: 200,
    packFee: "500000",
    share,
    state: "sold",
  });
  const ROWS = [
    row(BEN, "frog", "2026-12-15T10:00:00Z", "250000"),
    row(BEN, "toad", "2026-12-15T11:00:00Z", "500000"),
    row(BEN, "frog", "2026-12-16T09:00:00Z", "250000"),
    row(CARLA, "newt", "2026-12-15T12:00:00Z", "250000"),
  ];
  const deps = {
    key: KEY,
    record: async () => [],
    ownerRecord: async (who?: string) => ROWS.filter((r) => !who || r.owner === who),
  };
  const ask = (query: string, key?: string) =>
    new Request(`http://localhost/api/internal/checkout-rips${query}`, {
      headers: key ? { authorization: `Bearer ${key}` } : {},
    });

  it("lists each paid rip and totals each owner's share by page, in the dates asked", async () => {
    const body = await (await recordReply(ask("?from=2026-12-15&to=2026-12-16", KEY), deps)).json();
    expect(body.ownerRips).toHaveLength(3);
    expect(body.owedOwners).toEqual({
      [BEN]: {
        rips: 2,
        share: "750000",
        pages: { frog: { rips: 1, share: "250000" }, toad: { rips: 1, share: "500000" } },
      },
      [CARLA]: { rips: 1, share: "250000", pages: { newt: { rips: 1, share: "250000" } } },
    });
    expect(body.decimals).toBe(6);
  });

  it("reads one owner's rips when asked", async () => {
    const body = await (await recordReply(ask(`?owner=${BEN}`, KEY), deps)).json();
    expect(Object.keys(body.owedOwners)).toEqual([BEN]);
    expect(body.owedOwners[BEN]).toMatchObject({ rips: 3, share: "1000000" });
  });

  it("refuses a stranger: no key or a wrong key reads no owner's record", async () => {
    for (const request of [ask(`?owner=${BEN}`), ask(`?owner=${BEN}`, `${KEY}x`), ask("", BEN)]) {
      const response = await recordReply(request, deps);
      expect(response.status).toBe(401);
      expect(await response.text()).not.toContain("250000");
    }
    expect((await recordReply(ask("", KEY), { ...deps, key: undefined })).status).toBe(404);
  });
});

describe("a version 4 checkout file opened by version 5", () => {
  const SESSION = "d".repeat(32);
  it("keeps every session after a copy, owes nothing for old page rips, and records the next one", async () => {
    loadFixture(file, "checkout-v4-fees");
    purchases.set("old", paid());
    purchases.set("app-old", paid());
    const { store, routes, ripAndSell, fromPage } = world();
    const backup = new DatabaseSync(snapshot(file, 4), { readOnly: true });
    expect(backup.prepare("PRAGMA user_version").get()).toEqual({ user_version: 4 });
    backup.close();
    expect(store.get(SESSION)).toMatchObject({ kind: "public", purchaseId: "old" });
    expect(store.pagePurchases(PAGE, 0)).toMatchObject([{ purchase: "old", boundAt: T0 + 1, fee: null }]);
    expect(await routes.ownerRecord()).toEqual([]);
    expect((await routes.record()).map((r) => [r.app, r.share])).toEqual([["ben-perps", "125000"]]);
    await ripAndSell(await fromPage(), "new");
    expect((await routes.ownerRecord()).map((r) => [r.owner, r.share])).toEqual([[BEN, "250000"]]);
    store.close();
    const after = new DatabaseSync(file);
    expect(after.prepare("PRAGMA user_version").get()).toEqual({ user_version: 8 });
    expect(
      after.prepare("SELECT name FROM sqlite_master WHERE type = 'trigger' ORDER BY name").all(),
    ).toEqual(
      ["purchase_bound", "sale_signature_once", "sessions_terms_fixed", "swap_signature_once"].map(
        (name) => ({
          name,
        }),
      ),
    );
    expect(
      after
        .prepare("SELECT purchase_id, pack_fee_bps, fee_owner FROM session_purchases ORDER BY purchase_id")
        .all(),
    ).toEqual([
      { purchase_id: "app-old", pack_fee_bps: null, fee_owner: null },
      { purchase_id: "new", pack_fee_bps: 200, fee_owner: BEN },
      { purchase_id: "old", pack_fee_bps: null, fee_owner: null },
    ]);
    expect(readdirSync(dir).some((path) => path.endsWith(".partial"))).toBe(false);
    expect(() => after.exec(`UPDATE sessions SET wallet = '${BEN}' WHERE id = '${SESSION}'`)).toThrow(
      "keeps what it was opened with",
    );
    after.close();
  });
});

it("credits only the delivered replacement when the first payment lands late and is refunded", async () => {
  const { store, routes, fromPage } = world();
  const app = store.open(
    {
      id: "a".repeat(32),
      app: "ben-perps",
      reference: null,
      returnUrl: "https://perps.example/deposit",
      packs: ["pokemon_25"],
      depositToken: null,
    },
    T0,
  );
  // A session belongs to one partner. Replay the same purchases under each kind of session.
  for (const id of [app.id, await fromPage()]) {
    const first = `${id}-p1`;
    const second = `${id}-p2`;
    const bind = (purchaseId: string) => {
      purchases.set(purchaseId, purchase());
      const s = store.get(id) ?? expect.fail();
      const fee = s.kind === "app" ? { packFeeBps: 200 } : { packFeeBps: 200, owner: BEN };
      expect(store.bind(s, purchaseId, fee, T0)).toBe(true);
    };
    bind(first);
    purchases.set(first, purchase({ payment: "expired" }));
    bind(second);
    purchases.set(second, paid({ signature: "Pay-p2" }));
    purchases.set(first, paid({ signature: "Pay-p1", delivered: false }));
  }
  const parts = (r: { paymentSignature: string | null; share: string }) => [r.paymentSignature, r.share];
  const owners = (await routes.ownerRecord()).map(parts);
  expect(owners).toEqual([["Pay-p2", "125000"]]);
  expect((await routes.record()).map(parts)).toEqual(owners);
});

describe("an owner buying from their own page", () => {
  it("is owed nothing for their own pack, and is still owed for the next buyer's", async () => {
    const { routes, open, rip, sell } = world();
    const own = await open({ wallet: BEN, page: PAGE, source: "page", revision: 3 });
    await rip(own, "bens-own", BEN);
    sell(own);
    expect(await routes.ownerRecord(BEN)).toEqual([]);
    const anas = await open({ page: PAGE, source: "page", revision: 3 });
    await rip(anas, "anas", ANA);
    expect((await routes.ownerRecord(BEN)).map((r) => [r.wallet, r.share])).toEqual([[ANA, "125000"]]);
  });
});

describe("an owner's own pack recorded before the rule", () => {
  it("owes nothing in the record or on the owner's own report, as a pack reserved today", async () => {
    const { store, routes, open } = world();
    const own = await open({ wallet: BEN, page: PAGE, source: "page", revision: 3 });
    const s = store.get(own);
    if (!s) throw new Error("no session");
    purchases.set("old-own", paid({ wallet: BEN }));
    expect(store.bind(s, "old-own", { packFeeBps: PACK_FEE_BPS, owner: BEN }, T0)).toBe(true);
    expect(store.ownerFees(BEN)).toHaveLength(1);
    expect(await routes.ownerRecord(BEN)).toEqual([]);
    const totals = report(
      store.pagePurchases(PAGE, 0),
      BEN,
      0,
      Number.MAX_SAFE_INTEGER,
      () => ({ price: 25_000_000n, createdAt: T0 }),
      () => 0,
    )[0];
    expect([totals.packs, totals.earned]).toEqual([1, "0"]);
  });
});
