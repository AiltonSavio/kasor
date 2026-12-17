import { join } from "node:path";
import { expect, it, onTestFinished, vi } from "vitest";
import * as notice from "@/lib/pullNotice";
import { createCheckoutSessions } from "@/server/checkout/session";
import { backupNow } from "@/server/purchases/runtime";
import { openPurchaseStore } from "@/server/purchases/store";
import { awardFacts } from "@/server/social/facts";
import { readPulls } from "@/server/social/read";
import { recorder } from "@/server/social/recorder";
import { openSocial } from "@/server/social/store";
import { sharedPath } from "../worker/publicCache";
import record from "./fixtures/dev-cc-mismatch-slowbro.json";
import { ANA, CARD, FROG, ok, perps, publicWorld, reserveFor, USDC } from "./helpers/checkout";
import { expectWriterLocked } from "./helpers/recordLock";

const T0 = Date.parse("2026-12-18T00:00:00Z");
function world() {
  const { dir, w, depsOf } = publicWorld();
  w.now = T0;
  const deps = depsOf();
  const sessions = createCheckoutSessions({
    ...deps,
    published: () => ({ mint: FROG, revision: 3, packs: w.onSale }),
  });
  const purchases = openPurchaseStore({ file: join(dir, "p.sqlite"), network: "devnet" });
  const file = join(dir, "social.sqlite");
  const open = (path = file) =>
    openSocial({
      file: path,
      network: "devnet",
      secret: "stable test secret",
      now: w.now,
    });
  let social = open();
  const alert = vi.fn();
  const card = vi.fn(async (_: string): Promise<unknown> => ({ ...record, insuredValue: "250" }));
  const binding = vi.fn(deps.store.purchaseBinding);
  const owner = vi.fn((): string | undefined => ANA);
  const lane = () => recorder({ social, purchases, binding, owner, card, alert, now: () => w.now });
  let run = lane();
  onTestFinished(() => {
    social.close();
    purchases.close();
    deps.store.close();
  });
  let n = 0;
  async function rip(at: number, destination?: string, app = false) {
    const { id: session } = ok(
      app
        ? await sessions.openApp({ ...perps, depositToken: FROG }, { returnUrl: perps.returnUrls[0] })
        : await sessions.openPublic({
            wallet: ANA,
            ...(destination ? { destination } : { source: "page", page: "frog", revision: 3 }),
          }),
    ).session;
    const packType = "pokemon_25";
    const token = String(++n);
    const p = purchases.reserve({
      wallet: ANA,
      packType,
      price: 25000000,
      attempt: token,
      holderHash: token,
      now: at - 4,
    });
    if (p.kind !== "created") throw new Error(p.kind);
    const id = p.purchase.id;
    expect(
      await reserveFor(
        () => sessions,
        () => w,
      )(session, packType, id),
    ).toBeUndefined();
    const signature = `pay-signature-${token}`,
      openSignature = `delivery-signature-${token}`;
    purchases.issue(
      id,
      {
        memo: `memo${token}`,
        signature,
        messageHash: token,
        blockhash: "block",
        hintSlot: 1,
        unsignedTx: "unsigned",
        amount: 25000000,
        mint: USDC,
        destination: "vault",
      },
      at - 4,
    );
    purchases.accept(token, `signed${token}`, true, at - 3);
    purchases.observe(id, { seen: "finalized", err: false, contextSlot: 10, slot: 9 }, at - 2);
    purchases.candidate(
      id,
      {
        address: CARD,
        name: record.itemName,
        imageUrl: "https://img/1",
        rarity: "Rare",
        insuredValue: 70,
        openSignature,
        awardJson: "{}",
      },
      at - 1,
    );
    expect(purchases.deliver(id, 11, at, openSignature)).toBe(true);
    return { id, session, signature, openSignature };
  }
  const read = (query = `mint=${FROG}`) =>
    readPulls(new Request(`https://example.org/api/pulls?${query}`), social).json();
  return {
    w,
    read,
    rip,
    owner,
    store: () => social,
    alert,
    card,
    binding,
    purchases,
    open,
    file,
    backup: () => backupNow(social, join(dir, "snapshots"), w.now, "pulls"),
    tick: () => run(),
    restart(path?: string) {
      social.close();
      social = open(path);
      run = lane();
    },
  };
}
it("shows a page delivery once with only public facts, even after a rebuild", async () => {
  const x = world();
  await x.tick();
  const privateFields = await x.rip(++x.w.now);
  await x.tick();
  await x.tick();
  const feed = await x.read();
  expect(feed).toHaveLength(1);
  const [pull] = feed;
  expect(pull).toMatchObject({
    mint: FROG,
    pack: "pokemon_25",
    card: { address: CARD, name: record.itemName, imageUrl: "https://img/1" },
    facts: { grade: 10, franchise: "Pokemon", character: "slowbro", insuredValue: 70 },
    wallet: "8xAn…1111",
    deliveredAt: x.w.now,
    backfilled: false,
  });
  expect(await x.read(`id=${pull.id}`)).toEqual(pull);
  for (const value of [ANA, ...Object.values(privateFields)])
    expect(JSON.stringify(feed)).not.toContain(value);
  x.restart(`${x.file}.rebuilt`);
  await x.tick();
  expect((await x.read())[0].id).toBe(pull.id);
});
it("keeps unclaimed tokens, skips USDC and catches a late mark with an earlier delivery time", async () => {
  const x = world();
  await x.tick();
  await x.rip(T0 + 5, FROG);
  await x.tick();
  await x.rip(T0 + 3, FROG);
  await x.rip(T0 + 7, USDC);
  await x.tick();
  expect((await x.read()).map((p: { deliveredAt: number }) => p.deliveredAt)).toEqual([T0 + 5, T0 + 3]);
  expect(await x.read(`mint=${USDC}`)).toEqual([]);
  expect(x.card).toHaveBeenCalledTimes(2);
});
it("persists unresolved bindings, alerts once after a day and retries across restart", async () => {
  const x = world();
  await x.rip(T0 - 1);
  x.binding
    .mockImplementationOnce(() => {
      throw Error("unavailable");
    })
    .mockReturnValueOnce(undefined);
  await x.tick();
  expect(await x.read()).toEqual([]);
  x.w.now += 86400001;
  x.restart();
  await x.tick();
  expect(x.alert).toHaveBeenCalledTimes(1);
  x.w.now += 20000;
  await x.tick();
  expect(await x.read()).toMatchObject([{ wallet: "an early buyer", backfilled: true }]);
  expect(x.alert).toHaveBeenCalledTimes(1);
});
it("reconciles an event missed behind the cursor and retries facts without delaying the Pull", async () => {
  const x = world();
  await x.tick();
  const events = vi.spyOn(x.purchases, "deliveryEvents").mockReturnValueOnce({ after: 999, ids: [] });
  await x.rip(++x.w.now);
  await x.tick();
  events.mockRestore();
  expect(await x.read()).toEqual([]);
  x.card.mockRejectedValueOnce(Error("offline"));
  x.w.now += 3600000;
  await x.tick();
  expect(await x.read()).toMatchObject([{ facts: { insuredValue: 70, grade: null } }]);
  x.w.now += 60000;
  await x.tick();
  expect(await x.read()).toMatchObject([{ facts: { grade: 10 } }]);
});
it("bounds by events scanned, even through empty pages", async () => {
  const x = world();
  const { id } = await x.rip(T0);
  expect(x.purchases.deliveryEvents(0, 2)).toEqual({ after: 2, ids: [] });
  expect(x.purchases.deliveryEvents(2, 100).ids).toEqual([id]);
});
it("refuses a second recorder and a different network", () => {
  const x = world();
  expect(() => x.open()).toThrow(/locked|busy/);
  expectWriterLocked(x.file);
  x.restart(`${x.file}.other`);
  const dates = vi
    .spyOn(notice, "PULL_WALLET_NOTICE_EFFECTIVE_AT", "get")
    .mockReturnValue({ mainnet: T0, devnet: T0 });
  onTestFinished(() => dates.mockRestore());
  expect(() =>
    openSocial({
      file: x.file,
      secret: "test",
      network: "mainnet",
      now: T0,
    }),
  ).toThrow(/devnet/);
});
it("does not infer a grade or species from a substring or a mixed Pack", () => {
  expect(awardFacts({ ...record, gradingCompany: "NotPSA", itemName: "Slowbrother" }, null)).toEqual({
    grade: null,
    franchise: "Pokemon",
    character: null,
    insuredValue: null,
  });
  expect(
    awardFacts({ ...record, category: "One Piece", gradingCompany: "BGS", grade: "9.5" }, 70),
  ).toMatchObject({
    grade: 9.5,
    character: null,
  });
});
it("answers empty with recording off", async () => {
  for (const [query, result] of [
    [`mint=${FROG}`, []],
    ["id=abc", null],
  ])
    expect(await readPulls(new Request(`https://example.org/api/pulls?${query}`), undefined).json()).toEqual(
      result,
    );
});

it("restores a checked snapshot with the original boundary and catches up in order", async () => {
  const x = world();
  await x.rip(T0 - 5);
  await x.rip(T0 - 10);
  await x.tick();
  const backup = x.backup();
  x.w.now += 100;
  await x.rip(T0 + 20);
  x.restart(backup);
  await x.tick();
  expect(await x.read()).toMatchObject([
    { deliveredAt: T0 + 20, backfilled: false, wallet: "8xAn…1111" },
    { deliveredAt: T0 - 5, backfilled: true, wallet: "an early buyer" },
    { deliveredAt: T0 - 10, backfilled: true, wallet: "an early buyer" },
  ]);
});
it("moves past old event history after a sweep", async () => {
  const x = world();
  await x.rip(T0 - 1);
  const read = vi.spyOn(x.purchases, "deliveryEvents");
  await x.tick();
  expect(read).not.toHaveBeenCalled();
  await x.tick();
  expect(read.mock.calls[0][0]).toBeGreaterThan(0);
});

it("excludes an App even when its deposit token is the same mint", async () => {
  const x = world();
  await x.rip(T0, undefined, true);
  await x.tick();
  expect(await x.read()).toEqual([]);
  expect(x.card).not.toHaveBeenCalled();
});
it("retries a missing card record after an empty response", async () => {
  const x = world();
  await x.rip(T0);
  x.card.mockResolvedValueOnce({});
  await x.tick();
  x.w.now += 30000;
  await x.tick();
  expect(await x.read()).toMatchObject([{ facts: { grade: 10 } }]);
});
it("uses the notice instant even on rebuild", async () => {
  const x = world();
  for (const t of [T0 - 1, T0, T0 + 1]) await x.rip(t);
  await x.tick();
  const original = await x.read();
  x.w.now += 500;
  x.restart(`${x.file}.new`);
  await x.tick();
  const visibility = ({ id, wallet }: { id: string; wallet: string }) => ({ id, wallet });
  expect((await x.read()).map(visibility)).toEqual(original.map(visibility));
  expect(await x.read()).toMatchObject([
    { wallet: "8xAn…1111" },
    { wallet: "8xAn…1111" },
    { wallet: "an early buyer" },
  ]);
});
it("defers a missing page and isolates a bad wallet", async () => {
  const x = world();
  const bad = await x.rip(T0);
  await x.rip(T0 + 1);
  await x.rip(T0 + 2, FROG);
  const get = x.purchases.get;
  vi.spyOn(x.purchases, "get").mockImplementation((id) => {
    const row = get(id);
    return row && id === bad.id ? { ...row, wallet: "wrong" } : row;
  });
  x.owner.mockReturnValueOnce(ANA).mockReturnValueOnce(undefined);
  await x.tick();
  expect(await x.read()).toHaveLength(1);
  x.w.now += 60000;
  await x.tick();
  expect(await x.read()).toHaveLength(2);
  expect(x.alert).toHaveBeenCalledTimes(1);
});
it("accepts known grade formats only and stops retrying empty facts at deadline", async () => {
  for (const [gradingCompany, grade, expected] of [
    ["PSA", "10", 10],
    ["BGS", "9.5", 9.5],
    ["CGC", "10", 10],
    ["PSA", "unknown 10", null],
  ])
    expect(awardFacts({ gradingCompany, grade }, 70).grade).toBe(expected);
  const x = world();
  await x.rip(T0 + 1);
  x.card.mockResolvedValue({ grade: "unknown 10", category: " " });
  await x.tick();
  x.w.now += 30000;
  await x.tick();
  x.w.now += 90000;
  await x.tick();
  expect(x.card).toHaveBeenCalledTimes(2);
});
it("paginates ties with a public cursor, caches reads and limits visitors", async () => {
  const x = world();
  for (let i = 0; i < 51; i++) await x.rip(T0);
  await x.tick();
  const feed = await x.read();
  expect(feed).toHaveLength(50);
  const last = feed[49];
  const next = await x.read(`mint=${FROG}&before=${T0},${last.id}`);
  expect(next).toHaveLength(1);
  expect(feed).not.toContainEqual(next[0]);
  const request = (q: string) =>
    readPulls(
      new Request(`https://example.org/api/pulls?${q}`, { headers: { "x-real-ip": "203.0.113.10" } }),
      x.store(),
    );
  expect(sharedPath("/api/pulls")).toBe(true);
  expect(request(`mint=${FROG}`).headers.get("cache-control")).toContain("s-maxage=15");
  expect(request(`id=${last.id}`).headers.get("cache-control")).toContain("s-maxage=60");
  expect(request("before=bad").status).toBe(400);
  for (let i = 0; i < 240; i++) request("mint=abc");
  expect(request("mint=abc").status).toBe(429);
});
it("sweeps 100,000 deliveries in bounded turns across restart and remembers exclusions", async () => {
  const x = world();
  await x.rip(T0, USDC);
  const excluded = x.binding(x.purchases.deliveredIds(0, 500).ids[0]);
  x.binding.mockReturnValue(excluded);
  x.purchases.unsafeExec(`BEGIN;
 WITH RECURSIVE seq(n) AS (VALUES(1) UNION ALL SELECT n+1 FROM seq WHERE n<99999)
 INSERT INTO purchases(id,network,wallet,created_at,hold,payment,signed_tx,signature,memo,updated_at,cause)
 SELECT n,'devnet','buyer',1,'void','paid','signed',n,n,1,'adopted' FROM seq;
 UPDATE purchases SET card='candidate',card_address=id,open_signature=id,card_name='Test',version=version+1 WHERE card='none';
 UPDATE purchases SET card='delivered',delivered_slot=1,delivered_at=1,version=version+1,cause='delivered' WHERE card='candidate';COMMIT;`);
  const scan = vi.spyOn(x.purchases, "deliveredIds");
  x.binding.mockClear();
  for (let i = 0; i < 200; i++) {
    if (i === 20) x.restart();
    const count = x.binding.mock.calls.length;
    await x.tick();
    expect(x.binding.mock.calls.length - count).toBeLessThanOrEqual(500);
    expect(scan.mock.results[i].value.ids.length).toBeLessThanOrEqual(500);
  }
  expect(x.binding).toHaveBeenCalledTimes(100000);
  x.w.now += 3600000;
  await x.tick();
  expect(x.binding).toHaveBeenCalledTimes(100000);
}, 90000);

it("retires overdue retries without leaving unseen backfill Cards unread", async () => {
  const x = world();
  for (let i = 0; i < 5; i++) await x.rip(i === 4 ? T0 - 1 : T0 + 1);
  x.card.mockResolvedValue(null);
  await x.tick();
  expect(x.card).toHaveBeenCalledTimes(4);
  x.w.now += 120000;
  await x.tick();
  expect(x.card).toHaveBeenCalledTimes(5);
  await x.tick();
  expect(x.card).toHaveBeenCalledTimes(5);
});

it.each([
  ["PSA", "1.5", 1.5],
  ["PSA", "8.5", 8.5],
  ["PSA", "9.5", null],
  ["PSA", "GEM MT 10", 10],
  ["PSA", "PR 10", null],
  ["PSA", "GEM MT 6", null],
  ["PSA", "PR 1", 1],
  ["PSA", "MINT 9", 9],
  ["BGS", "GEM MINT 9.5", 9.5],
  ["BGS", "GEM MINT 10", null],
  ["BVG", "9.5", 9.5],
  ["CGC", "9.5", 9.5],
  ["CGC", "PRISTINE 10", 10],
  ["SGC", "9.5", 9.5],
  ["SGC", "1", 1],
  ["TAG", "10", null],
  ["PSA", "0.5", null],
  ["BGS", "8.75", null],
  ["CGC", "10.5", null],
] as const)("checks %s grade %s", (gradingCompany, grade, expected) => {
  expect(awardFacts({ gradingCompany, grade }, null).grade).toBe(expected);
});

it.each([false, true])("immediately replays a restore from event 1000 to 800, mid-sweep %s", async (mid) => {
  const x = world();
  await x.rip(T0);
  const scan = vi.spyOn(x.purchases, "deliveredIds");
  scan.mockReturnValueOnce({ ids: [], after: 500, until: mid ? 1200 : 500, cursor: 1000 });
  await x.tick();
  x.restart();
  const original = x.purchases.deliveredIds.bind(x.purchases);
  const page = original(0, 500);
  scan.mockClear();
  scan.mockReturnValueOnce({ ...page, cursor: 800 });
  vi.spyOn(x.purchases, "lastEvent").mockReturnValue(800);
  await x.tick();
  expect(scan).toHaveBeenCalledWith(0, 500, undefined);
  expect(x.store().state().cursor).toBe(800);
  expect(await x.read()).toHaveLength(1);
});

it("reads live facts before 500 backfilled Cards and persists completion", async () => {
  const x = world();
  const { id } = await x.rip(T0 - 1);
  const sample = x.purchases.get(id);
  if (!sample) throw Error("missing sample");
  const binding = x.binding(id);
  const ids = Array.from({ length: 500 }, (_, i) => String(i));
  vi.spyOn(x.purchases, "deliveredIds").mockReturnValueOnce({ ids, after: 500, until: 500, cursor: 0 });
  x.binding.mockReturnValue(binding);
  vi.spyOn(x.purchases, "get").mockImplementation((key) => ({
    ...sample,
    id: key,
    cardAddress: key,
    deliveredAt: key === "live" ? T0 + 1 : T0 - 1,
  }));
  vi.spyOn(x.purchases, "deliveryEvents")
    .mockReturnValueOnce({ after: 1, ids: ["live"] })
    .mockReturnValue({ after: 1, ids: [] });
  expect(x.store().state().backfill_complete).toBe(0);
  x.card.mockResolvedValueOnce(null);
  await x.tick();
  expect(
    x
      .store()
      .unread(T0)
      .every((r) => r.deadline === null),
  ).toBe(true);
  x.restart();
  expect(x.store().state().backfill_complete).toBe(1);
  x.w.now += 2000;
  await x.tick();
  expect(x.card.mock.calls[4][0]).toBe("live");
  for (let i = 0; i < 125; i++) {
    x.w.now += 2000;
    await x.tick();
  }
  expect(x.card).toHaveBeenCalledTimes(502);
  expect(x.store().unread(x.w.now)).toEqual([]);
});
