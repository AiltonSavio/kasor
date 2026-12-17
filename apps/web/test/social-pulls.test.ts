import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { expect, it, onTestFinished, vi } from "vitest";
import * as notice from "@/lib/pullNotice";
import { createCheckoutSessions } from "@/server/checkout/session";
import { backupNow, every } from "@/server/purchases/runtime";
import { openPurchaseStore } from "@/server/purchases/store";
import { awardFacts } from "@/server/social/facts";
import { readPull, readPulls } from "@/server/social/read";
import { recorder } from "@/server/social/recorder";
import { openSocial } from "@/server/social/store";
import record from "./fixtures/dev-cc-mismatch-slowbro.json";
import { ANA, BEN, CARD, FROG, ok, perps, publicWorld, reserveFor, USDC } from "./helpers/checkout";
import { showsNeverShown } from "./helpers/playerWords";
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
  let purchases = openPurchaseStore({ file: join(dir, "p.sqlite"), network: "devnet" });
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
  const owner = vi.fn((): string | null | undefined => ANA);
  const lane = () => recorder({ social, purchases, binding, owner, card, alert, now: () => w.now });
  let run = lane();
  onTestFinished(() => {
    social.close();
    purchases.close();
    deps.store.close();
  });
  let n = 0;
  async function rip(at: number, destination?: string, app = false, wallet = ANA, insuredValue = 70) {
    const { id: session } = ok(
      app
        ? await sessions.openApp({ ...perps, depositToken: FROG }, { returnUrl: perps.returnUrls[0] })
        : await sessions.openPublic({
            wallet,
            ...(destination ? { destination } : { source: "page", page: "frog", revision: 3 }),
          }),
    ).session;
    const packType = "pokemon_25";
    const token = String(++n);
    const p = purchases.reserve({
      wallet,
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
      )(session, packType, id, { wallet }),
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
        insuredValue,
        openSignature,
        awardJson: "{}",
      },
      at - 1,
    );
    expect(purchases.deliver(id, 11, at, openSignature)).toBe(true);
    return { id, session, signature, openSignature };
  }
  const read = (mint = FROG, before?: string) => readPulls(social, mint, before);
  return {
    w,
    read,
    rip,
    owner,
    store: () => social,
    alert,
    card,
    binding,
    publicBinding: deps.store.publicOfPurchase,
    get purchases() {
      return purchases;
    },
    open,
    file,
    backup: () => backupNow(social, join(dir, "snapshots"), w.now, "pulls"),
    tick: () => run(),
    restart(path?: string, purchaseFile?: string) {
      social.close();
      if (purchaseFile) {
        purchases.close();
        purchases = openPurchaseStore({ file: purchaseFile, network: "devnet" });
      }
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
  const feed = x.read();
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
  expect(readPull(x.store(), pull.id)).toEqual(pull);
  for (const value of [ANA, ...Object.values(privateFields)])
    expect(JSON.stringify(feed)).not.toContain(value);
  x.restart(`${x.file}.rebuilt`);
  await x.tick();
  expect(x.read()[0].id).toBe(pull.id);
});
it("keeps unclaimed tokens, skips USDC and catches a late mark with an earlier delivery time", async () => {
  const x = world();
  await x.tick();
  await x.rip(T0 + 5, FROG);
  await x.tick();
  await x.rip(T0 + 3, FROG);
  await x.rip(T0 + 7, USDC);
  await x.tick();
  expect(x.read().map((p: { deliveredAt: number }) => p.deliveredAt)).toEqual([T0 + 5, T0 + 3]);
  expect(x.read(USDC)).toEqual([]);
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
  expect(x.read()).toEqual([]);
  x.w.now += 86400001;
  x.restart();
  await x.tick();
  expect(x.alert.mock.calls.map(([event]) => event)).toEqual(["scan-failed", "unresolved-binding"]);
  x.w.now += 20000;
  await x.tick();
  expect(x.read()).toMatchObject([{ wallet: "an early buyer", backfilled: true }]);
  expect(x.alert.mock.calls.map(([event]) => event)).toEqual(["scan-failed", "unresolved-binding"]);
});
it("reconciles an event missed behind the cursor and retries facts without delaying the Pull", async () => {
  const x = world();
  await x.tick();
  const events = vi.spyOn(x.purchases, "deliveryEvents").mockReturnValueOnce({ after: 999, ids: [] });
  await x.rip(++x.w.now);
  await x.tick();
  events.mockRestore();
  expect(x.read()).toEqual([]);
  x.card.mockRejectedValueOnce(Error("offline"));
  x.w.now += 3600000;
  await x.tick();
  expect(x.read()).toMatchObject([{ facts: { insuredValue: 70, grade: null } }]);
  x.w.now += 60000;
  await x.tick();
  expect(x.read()).toMatchObject([{ facts: { grade: 10 } }]);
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
it("answers empty with recording off", () => {
  expect(readPulls(undefined, FROG)).toEqual([]);
  expect(readPull(undefined, "abc")).toBeNull();
});

it("returns no Pull for a private purchase id or another community", async () => {
  const x = world();
  const { id } = await x.rip(T0);
  await x.tick();
  expect(readPull(x.store(), id)).toBeNull();
  expect(x.read(USDC)).toEqual([]);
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
  expect(x.read()).toMatchObject([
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
  const { id } = await x.rip(T0, undefined, true);
  expect(x.binding(id)?.kind).toBe("app");
  expect(x.publicBinding(id)).toBeUndefined();
  await x.tick();
  expect(x.read()).toEqual([]);
  expect(x.card).not.toHaveBeenCalled();
});
it("retries a missing card record after an empty response", async () => {
  const x = world();
  await x.rip(T0);
  x.card.mockResolvedValueOnce({});
  await x.tick();
  x.w.now += 30000;
  await x.tick();
  expect(x.read()).toMatchObject([{ facts: { grade: 10 } }]);
});
it("uses the notice instant even on rebuild", async () => {
  const x = world();
  for (const t of [T0 - 1, T0, T0 + 1]) await x.rip(t);
  await x.tick();
  const original = x.read();
  x.w.now += 500;
  x.restart(`${x.file}.new`);
  await x.tick();
  const visibility = ({ id, wallet }: { id: string; wallet: string }) => ({ id, wallet });
  expect(x.read().map(visibility)).toEqual(original.map(visibility));
  expect(x.read()).toMatchObject([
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
  expect(x.read()).toHaveLength(1);
  x.w.now += 60000;
  await x.tick();
  expect(x.read()).toHaveLength(2);
  expect(x.alert.mock.calls.map(([, detail]) => detail.purchase)).toEqual([bad.id, bad.id]);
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
it("limits the feed to 50 and paginates ties with a public cursor", async () => {
  const x = world();
  for (let i = 0; i < 51; i++) await x.rip(T0);
  await x.tick();
  const feed = x.read();
  expect(feed).toHaveLength(50);
  const last = feed[49];
  const next = x.read(FROG, `${T0},${last.id}`);
  expect(next).toHaveLength(1);
  expect(feed).not.toContainEqual(next[0]);
  for (const cursor of ["bad", `${T0},short`, `9007199254740992,${last.id}`]) {
    expect(() => x.read(FROG, cursor)).toThrow("Invalid cursor");
  }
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
  expect(x.card).toHaveBeenCalledTimes(6);
  await x.tick();
  expect(x.card).toHaveBeenCalledTimes(6);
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
  expect(x.read()).toHaveLength(1);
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
      .every((r) => r.backfilled === 1),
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

it("defers an address purchase when pages are unavailable and records the owner on retry", async () => {
  const x = world();
  await x.rip(T0, FROG);
  const recorded = vi.spyOn(x.store(), "record");
  x.owner.mockReturnValueOnce(undefined);
  await x.tick();
  expect(x.read()).toEqual([]);
  x.w.now += 10000;
  await x.tick();
  expect(x.owner).toHaveBeenCalledWith(undefined, FROG, ANA);
  expect(recorded.mock.calls[0][2]).toBe(ANA);
});

it("keeps the timer busy until all Card reads settle after a failed write", async () => {
  const x = world();
  await x.rip(T0);
  await x.rip(T0 + 1);
  vi.useFakeTimers();
  onTestFinished(() => {
    vi.useRealTimers();
  });
  const waiting = Promise.withResolvers<unknown>();
  x.card.mockResolvedValueOnce(record).mockReturnValueOnce(waiting.promise);
  vi.spyOn(x.store(), "facts").mockImplementationOnce(() => {
    throw Error("write failed");
  });
  const running = { timers: [] as ReturnType<typeof setInterval>[] };
  every(running, "pulls", 2000, x.tick, x.alert);
  await vi.advanceTimersByTimeAsync(4000);
  expect(x.card).toHaveBeenCalledTimes(2);
  expect(x.alert).toHaveBeenCalledWith(
    "scan-failed",
    expect.objectContaining({ purchase: expect.any(String) }),
  );
  waiting.resolve(record);
  await vi.advanceTimersByTimeAsync(0);
  expect(x.alert).toHaveBeenCalledWith("lane-failed", expect.objectContaining({ lane: "pulls" }));
});

it("attributes unreadable social snapshots to the social lane", async () => {
  const x = world();
  const dir = join(dirname(x.file), "bad-snapshots");
  mkdirSync(dir);
  for (let i = 0; i < 24; i++) writeFileSync(join(dir, `pulls-devnet-00${i}.sqlite`), "invalid");
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  onTestFinished(() => log.mockRestore());
  backupNow(x.store(), dir, T0, "pulls");
  expect(log.mock.calls.map(([s]) => JSON.parse(s))).toContainEqual(
    expect.objectContaining({ msg: "social-alert", event: "backup-unreadable" }),
  );
});

it("records a null owner only after the pages store confirms an unclaimed mint", async () => {
  const x = world();
  const { id } = await x.rip(T0, FROG);
  expect(x.publicBinding(id)).toEqual(x.binding(id));
  x.owner.mockReturnValue(null);
  const write = vi.spyOn(x.store(), "record");
  await x.tick();
  expect(x.owner).toHaveBeenCalledWith(undefined, FROG, ANA);
  expect(write.mock.calls[0][2]).toBeNull();
});

it("retries a thrown pages read as unresolved rather than an invalid delivery", async () => {
  const x = world();
  await x.rip(T0, FROG);
  x.owner.mockImplementationOnce(() => {
    throw Error("unavailable");
  });
  await x.tick();
  expect(x.read()).toEqual([]);
  expect(x.alert).toHaveBeenCalledWith(
    "scan-failed",
    expect.objectContaining({ purchase: expect.any(String) }),
  );
  x.w.now += 10000;
  await x.tick();
  expect(x.read()).toHaveLength(1);
});

type World = ReturnType<typeof world>;
function snapshot(x: World) {
  const path = `${x.file}.copy`;
  x.store().backup(path);
  const db = new DatabaseSync(path);
  onTestFinished(() => db.close());
  return db;
}
const feedOf = (x: World) => readPulls(x.store(), FROG, undefined, "WIF");
const awards = (x: World) => feedOf(x).map((p) => p.firsts.map((f) => f.rule));

it("awards one character across concurrent reads and refuses a duplicate in SQLite", async () => {
  const x = world();
  x.owner.mockReturnValue(null);
  const a = await x.rip(++x.w.now, FROG);
  x.w.now += 4000;
  const b = await x.rip(x.w.now, FROG, false, BEN);
  const wait = Promise.withResolvers<unknown>();
  x.card.mockReturnValue(wait.promise);
  const running = x.tick();
  expect(x.card).toHaveBeenCalledTimes(2);
  wait.resolve(record);
  await running;
  expect(
    awards(x)
      .flat()
      .filter((r) => r === "character"),
  ).toHaveLength(1);
  const first = feedOf(x).find((p) => p.firsts.length);
  if (!first) throw Error("Missing First");
  expect(first.headline).toBe("First Slowbro pulled on WIF's page");
  expect(readPull(x.store(), first.id, "WIF")).toEqual(first);
  const db = snapshot(x);
  const winner = db.prepare("SELECT purchase FROM firsts WHERE rule='character'").get();
  const other = winner?.purchase === a.id ? b.id : a.id;
  expect(() =>
    db
      .prepare(
        "INSERT INTO firsts SELECT network,mint,rule,subject,version,starts,rank,? FROM firsts WHERE rule='character'",
      )
      .run(other),
  ).toThrow(/UNIQUE constraint failed: firsts.network, firsts.mint, firsts.rule, firsts.subject/);
  expect(() => db.exec("UPDATE firsts SET subject=NULL")).toThrow(/NOT NULL/);
});

it("counts the owner but gives the next buyer the first Pack and record", async () => {
  const x = world();
  await x.rip(++x.w.now, undefined, false, ANA, 500);
  await x.tick();
  await x.rip(++x.w.now, undefined, false, BEN);
  await x.tick();
  expect(awards(x)).toEqual([
    expect.arrayContaining(["pack", "biggest", "grade", "character", "franchise"]),
    [],
  ]);
  expect(feedOf(x).map((p) => p.sequence)).toEqual([2, 1]);
});

it("freezes the deadline result while showing facts that arrived later", async () => {
  const x = world();
  x.owner.mockReturnValue(BEN);
  const { id } = await x.rip(++x.w.now);
  x.card.mockResolvedValue(null);
  await x.tick();
  x.w.now += 119999;
  await x.tick();
  expect(feedOf(x)[0].sequence).toBeNull();
  x.w.now++;
  await x.tick();
  expect(awards(x)).toEqual([["biggest", "pack"]]);
  const before = feedOf(x)[0].headline;
  x.store().facts(id, awardFacts(record, 250), ++x.w.now);
  await x.tick();
  expect(feedOf(x)[0]).toMatchObject({ headline: before, facts: { grade: 10, insuredValue: 70 } });
  expect(awards(x)).toEqual([["biggest", "pack"]]);
});

it("rolls back the claim and judgment when the notice insert fails", async () => {
  const x = world();
  x.owner.mockReturnValue(BEN);
  await x.rip(++x.w.now);
  const prepare = DatabaseSync.prototype.prepare;
  let sawJudgment = false;
  const spy = vi.spyOn(DatabaseSync.prototype, "prepare").mockImplementation(function (
    this: DatabaseSync,
    sql: string,
  ) {
    if (/INSERT INTO notices/i.test(sql)) {
      sawJudgment = !!prepare.call(this, "SELECT * FROM judgments").get();
      throw Error("notice fault");
    }
    return prepare.call(this, sql);
  });
  try {
    await x.tick();
    expect(x.alert).toHaveBeenCalledWith(
      "judgment-failed",
      expect.objectContaining({ purchase: expect.any(String) }),
    );
  } finally {
    spy.mockRestore();
  }
  expect(sawJudgment).toBe(true);
  const db = snapshot(x);
  for (const table of ["judgments", "firsts", "notices"])
    expect(db.prepare(`SELECT * FROM ${table}`).all()).toEqual([]);
  expect(feedOf(x)[0].sequence).toBeNull();
  x.w.now += 10000;
  await x.tick();
  expect(feedOf(x)[0].sequence).toBe(1);
});

it("orders backfill by delivery and id across restart and holds live notices", async () => {
  const x = world();
  x.owner.mockReturnValue(BEN);
  const later = await x.rip(T0 - 600001);
  const ties = [await x.rip(T0 - 600002), await x.rip(T0 - 600002)].map((p) => p.id).sort();
  const live = await x.rip(++x.w.now);
  x.card
    .mockResolvedValueOnce(record)
    .mockResolvedValueOnce(null)
    .mockResolvedValueOnce(null)
    .mockResolvedValueOnce(null);
  await x.tick();
  expect(feedOf(x).every((p) => p.sequence === null)).toBe(true);
  x.restart();
  x.w.now += 30000;
  await x.tick();
  x.restart();
  await x.tick();
  const db = snapshot(x);
  expect(db.prepare("SELECT purchase,sequence FROM pulls ORDER BY sequence").all()).toEqual(
    [...ties, later.id, live.id].map((purchase, i) => ({ purchase, sequence: i + 1 })),
  );
  expect(db.prepare("SELECT purchase FROM notices").all()).toEqual([{ purchase: live.id }]);
});

it("uses the purchase value, keeps ties out and never revises earlier records", async () => {
  const x = world();
  x.owner.mockReturnValue(BEN);
  for (const value of [70, 70, 1250]) {
    await x.rip(++x.w.now, undefined, false, ANA, value);
    await x.tick();
  }
  expect(awards(x).map((r) => r.includes("biggest"))).toEqual([true, false, true]);
  expect(feedOf(x)[0].headline).toBe("Biggest pull on WIF's page: $1,250.00");
  expect(feedOf(x)[1].headline).toContain("10");
});

it("starts a rule at its declared sequence and says when counting began", async () => {
  const { rules } = await import("@/server/social/firsts");
  const rule = rules.find((r) => r.id === "character");
  if (!rule) throw Error("Missing rule");
  const original = rule.starts;
  Object.assign(rule, { starts: 2 });
  onTestFinished(() => {
    Object.assign(rule, { starts: original });
  });
  const x = world();
  x.owner.mockReturnValue(BEN);
  for (let i = 0; i < 2; i++) await x.rip(++x.w.now);
  await x.tick();
  expect(awards(x).map((r) => r.includes("character"))).toEqual([true, false]);
  expect(feedOf(x)[0].headline).toContain("since Pack 2");
});

it("reserves round numbers for their exact sequence and guards every headline", async () => {
  const x = world();
  const { id } = await x.rip(++x.w.now);
  const p = x.purchases.get(id);
  const s = x.publicBinding(id);
  if (!p || !s) throw Error("Missing delivery");
  const store = x.store();
  store.enqueue([], { ...store.state(), backfill_complete: 1 }, x.w.now);
  store.finishScan();
  store.batch(() => {
    for (let i = 1; i <= 2000; i++) {
      const key = String(i);
      store.record(
        { ...p, id: key, deliveredAt: ++x.w.now, cardName: "Collector Crypt" },
        s,
        i === 500 ? ANA : BEN,
        x.w.now,
      );
      store.facts(key, awardFacts(record, 70), x.w.now);
      store.judge(x.w.now);
    }
  });
  const db = snapshot(x);
  expect(
    db
      .prepare("SELECT subject FROM firsts WHERE rule='round' ORDER BY CAST(subject AS INTEGER)")
      .all()
      .map((r) => r.subject),
  ).toEqual(["100", "1000", "2000"]);
  expect(feedOf(x)[0].headline).toBe("2,000th Pack on WIF's page");
  for (const p of readPulls(store, FROG, undefined, "CollectorCrypt")) {
    expect(showsNeverShown(p.headline)).toBe(false);
    expect(p.headline).not.toMatch(/collector\s*crypt/i);
  }
});

it("judges a live read before a slower sibling finishes", async () => {
  const x = world();
  x.owner.mockReturnValue(BEN);
  await x.rip(++x.w.now);
  await x.rip(++x.w.now);
  const wait = Promise.withResolvers<unknown>();
  x.card.mockReturnValueOnce(wait.promise);
  const running = x.tick();
  await new Promise((resolve) => setImmediate(resolve));
  const sequences = feedOf(x).map((p) => p.sequence);
  wait.resolve(record);
  await running;
  expect(sequences).toEqual([1, null]);
});

it("holds back a partial scan, then gives up missing historical facts at the absolute cutoff", async () => {
  const x = world();
  x.owner.mockReturnValue(BEN);
  const old = await x.rip(T0 - 1);
  const live = await x.rip(++x.w.now);
  vi.spyOn(x.purchases, "deliveredIds")
    .mockReturnValueOnce({ ids: [live.id], after: 1, until: 2, cursor: 0 })
    .mockReturnValueOnce({ ids: [old.id], after: 2, until: 2, cursor: 0 });
  x.card.mockResolvedValueOnce(record).mockResolvedValue(null);
  await x.tick();
  expect(feedOf(x)[0].sequence).toBeNull();
  for (let i = 0; i < 4; i++) {
    x.w.now += 30000;
    await x.tick();
  }
  expect(feedOf(x)[0].sequence).toBeNull();
  x.w.now += 1800000;
  await x.tick();
  expect(feedOf(x).map((p) => p.sequence)).toEqual([2, 1]);
  expect(awards(x)[1]).toEqual(["biggest", "pack"]);
});

it("guards each rule's words including outside names", async () => {
  const x = world();
  x.owner.mockReturnValue(BEN);
  await x.rip(++x.w.now);
  await x.tick();
  const { headline } = await import("@/server/social/firsts");
  for (const first of feedOf(x)[0].firsts) {
    const words = headline("Collector Crypt", "Core", null, [first]);
    expect(showsNeverShown(words)).toBe(false);
    expect(words).not.toMatch(/collector\s*crypt/i);
  }
});

it("keeps a timed-out purchase's insured value as the bar for the next record", async () => {
  const x = world();
  x.owner.mockReturnValue(BEN);
  await x.rip(++x.w.now, undefined, false, ANA, 250);
  x.card.mockResolvedValueOnce(null);
  await x.tick();
  x.w.now += 120000;
  await x.tick();
  await x.rip(++x.w.now);
  await x.tick();
  expect(awards(x)[0]).not.toContain("biggest");
  expect(awards(x)[1]).toEqual(["biggest", "pack"]);
});

it("restarts between judgments with independent, gapless community sequences", async () => {
  const x = world();
  x.owner.mockReturnValue(BEN);
  await x.rip(++x.w.now);
  await x.tick();
  const original = feedOf(x)[0];
  x.restart();
  const { id } = await x.rip(++x.w.now);
  const p = x.purchases.get(id);
  const session = x.publicBinding(id);
  if (!p || !session) throw Error("Missing delivery");
  x.store().record({ ...p, id: "another" }, { ...session, depositToken: "other", page: null }, null, x.w.now);
  await x.tick();
  x.restart();
  await x.tick();
  expect(feedOf(x)[1]).toEqual(original);
  expect(feedOf(x)[0].sequence).toBe(2);
  expect(x.read("other")[0].sequence).toBe(1);
  expect(snapshot(x).prepare("SELECT count(*) AS n FROM notices").get()?.n).toBe(3);
});

it("rejects a stamped version one file missing the awards index", () => {
  const x = world();
  const path = `${x.file}.damaged`;
  x.store().backup(path);
  const db = new DatabaseSync(path);
  db.exec("DROP INDEX awards");
  db.close();
  expect(() => x.open(path)).toThrow("does not match schema 1");
});

it("replays a restored file in delivery order even if Ben finishes first", async () => {
  const x = world();
  x.owner.mockReturnValue(null);
  await x.tick();
  const backup = x.backup();
  const ana = await x.rip(++x.w.now, FROG);
  const ben = await x.rip(++x.w.now, FROG, false, BEN);
  x.w.now += 600000;
  x.restart(backup);
  const wait = Promise.withResolvers<unknown>();
  x.card.mockReturnValueOnce(wait.promise);
  const running = x.tick();
  await new Promise((resolve) => setImmediate(resolve));
  const before = feedOf(x).map((p) => p.sequence);
  wait.resolve(record);
  await running;
  expect(before).toEqual([null, null]);
  expect(feedOf(x).map((p) => p.sequence)).toEqual([2, 1]);
  const db = snapshot(x);
  expect(db.prepare("SELECT purchase FROM firsts WHERE rule='character'").get()?.purchase).toBe(ana.id);
  expect(db.prepare("SELECT purchase FROM notices").all()).toEqual([{ purchase: ben.id }]);
  expect(db.prepare("SELECT started,boundary FROM recorder").get()).toEqual({
    started: x.w.now,
    boundary: T0,
  });
});

it("never waits on an unknown mint", async () => {
  const x = world();
  await x.rip(T0 - 1);
  await x.rip(++x.w.now);
  x.binding.mockReturnValueOnce(undefined);
  await x.tick();
  expect(feedOf(x)[0].sequence).toBe(1);
});

it("excludes a known unresolved purchase after one day and keeps its reason after late resolution", async () => {
  const x = world();
  const old = await x.rip(T0 - 1, undefined, false, ANA, 250);
  await x.rip(++x.w.now);
  x.owner
    .mockReturnValueOnce(undefined)
    .mockReturnValueOnce(BEN)
    .mockReturnValueOnce(undefined)
    .mockReturnValue(BEN);
  await x.tick();
  expect(feedOf(x)[0].sequence).toBeNull();
  x.w.now += 86400000;
  await x.tick();
  expect(feedOf(x)[0].sequence).toBe(1);
  x.restart();
  x.w.now += 30000;
  await x.tick();
  expect(awards(x)[1]).toEqual(["biggest"]);
  expect(snapshot(x).prepare("SELECT purchase,seen,reason FROM exclusions").all()).toEqual([
    { purchase: old.id, seen: T0 + 1, reason: "unresolved-page" },
  ]);
});

it("reserves overdue pending retries and old facts under continuous live deliveries until cutoff", async () => {
  const x = world();
  const { id } = await x.rip(T0 - 1);
  const p = x.purchases.get(id);
  const s = x.publicBinding(id);
  if (!p || !s) throw Error("missing delivery");
  const store = x.store();
  store.enqueue(["retry"], { ...store.state(), backfill_complete: 1 }, T0);
  store.defer("retry", T0, false);
  store.finishScan();
  store.record(p, s, BEN, T0);
  for (let i = 1; i <= 59; i++) {
    const at = T0 + i * 30000;
    store.batch(() => {
      const ids = Array.from({ length: 500 }, (_, j) => `${i}-${j}`);
      store.enqueue(ids, store.state(), at);
      for (const key of ids.slice(0, 5)) store.record({ ...p, id: key, deliveredAt: at }, s, BEN, at);
    });
    expect(store.due(at).some((row) => row.purchase === "retry")).toBe(true);
    expect(store.unread(at).some((row) => row.purchase === id)).toBe(true);
    store.facts(id, null, at);
    store.judge(at);
    expect(readPulls(store, FROG).every((p) => p.sequence === null)).toBe(true);
  }
  store.judge(T0 + 1800000);
  expect(snapshot(x).prepare("SELECT sequence FROM pulls WHERE purchase=?").get(id)?.sequence).toBe(1);
});

it("folds franchise and character keys but keeps their original spelling", async () => {
  const x = world();
  x.owner.mockReturnValue(BEN);
  x.card.mockResolvedValueOnce({ ...record, category: "Pokémon" });
  await x.rip(++x.w.now);
  await x.rip(++x.w.now);
  await x.tick();
  expect(awards(x)[0]).toEqual([]);
  expect(feedOf(x)[1].firsts.find((f) => f.rule === "franchise")?.subject).toBe("pokemon");
  expect(
    snapshot(x).prepare("SELECT franchise FROM judgments ORDER BY judged_at LIMIT 1").get()?.franchise,
  ).toBe("Pokémon");
});

it("keeps old words when another version comes first, and handles hostile page names and ordinals", async () => {
  const { headline, rules, ordinal } = await import("@/server/social/firsts");
  const first = { rule: "pack", subject: "pack", version: 1, starts: 1 };
  const rule = rules.find((r) => r.id === "pack");
  if (!rule) throw Error("missing rule");
  const table = rules as (typeof rule)[];
  table.unshift({ ...rule, version: 2, words: () => "New words" });
  try {
    expect(headline("WIF", "", null, [first])).toBe("First Pack on WIF's page");
    expect(headline("WIF", "", null, [{ ...first, version: 2 }])).toBe("New words");
  } finally {
    table.shift();
  }
  const words = headline(`@WIF\n   https://bad\u0000${"a".repeat(60)}`, "", null, [first]);
  expect(words).not.toMatch(/@|:\/\/|\s{2}|\n|\p{Cc}/u);
  expect(Array.from(words.slice(14, -7))).toHaveLength(32);
  expect(words).toContain("…");
  expect([1, 2, 3, 11, 12, 13, 21, 102, 111].map(ordinal)).toEqual([
    "1st",
    "2nd",
    "3rd",
    "11th",
    "12th",
    "13th",
    "21st",
    "102nd",
    "111th",
  ]);
});

it("sets aside a failed scan with its purchase id and continues", async () => {
  const x = world();
  const bad = await x.rip(++x.w.now);
  await x.rip(++x.w.now);
  x.binding.mockImplementationOnce(() => {
    throw Error("scan fault");
  });
  await x.tick();
  expect(x.alert).toHaveBeenCalledWith("scan-failed", expect.objectContaining({ purchase: bad.id }));
  expect(feedOf(x)[0].sequence).toBe(1);
  await x.tick();
  expect(feedOf(x)).toHaveLength(1);
});

it("uses the latest applicable rule for new awards and the saved version for old ones", async () => {
  const x = world();
  x.owner.mockReturnValue(BEN);
  await x.rip(++x.w.now);
  await x.tick();
  const { rules } = await import("@/server/social/firsts");
  const rule = rules.find((r) => r.id === "character");
  if (!rule) throw Error("Missing rule");
  const table = rules as (typeof rule)[];
  table.push({ ...rule, version: 2, starts: 2, words: () => "New character" });
  try {
    x.card.mockResolvedValueOnce({ ...record, itemName: "Pikachu" });
    await x.rip(++x.w.now);
    await x.tick();
    expect(feedOf(x).map((p) => p.headline)).toEqual([
      "New character since Pack 2",
      "First Slowbro pulled on WIF's page",
    ]);
  } finally {
    table.pop();
  }
});

it("continues after a judgment failure in the same community", async () => {
  const x = world();
  const bad = await x.rip(++x.w.now);
  await x.rip(++x.w.now);
  const prepare = DatabaseSync.prototype.prepare;
  let fail = true;
  const spy = vi.spyOn(DatabaseSync.prototype, "prepare").mockImplementation(function (
    this: DatabaseSync,
    sql: string,
  ) {
    if (fail && sql.includes("INSERT INTO notices")) {
      fail = false;
      throw Error("broken notice");
    }
    return prepare.call(this, sql);
  });
  try {
    await x.tick();
  } finally {
    spy.mockRestore();
  }
  expect(feedOf(x).map((p) => p.sequence)).toEqual([1, null]);
  expect(x.alert).toHaveBeenCalledWith("judgment-failed", expect.objectContaining({ purchase: bad.id }));
});

it("classifies every purchase already queued at startup before giving out a First", async () => {
  const x = world();
  x.owner.mockReturnValue(BEN);
  const later = await x.rip(T0 - 1);
  const earlier = await x.rip(T0 - 2);
  const queue = [later.id, ...Array.from({ length: 499 }, (_, i) => String(i)), earlier.id];
  x.store().enqueue(queue, x.store().state(), T0);
  x.restart();
  await x.tick();
  expect(feedOf(x)[0].sequence).toBeNull();
  await x.tick();
  expect(feedOf(x).map((p) => p.sequence)).toEqual([2, 1]);
});

function noticeFault() {
  const prepare = DatabaseSync.prototype.prepare;
  return vi.spyOn(DatabaseSync.prototype, "prepare").mockImplementation(function (
    this: DatabaseSync,
    sql: string,
  ) {
    if (sql.includes("INSERT INTO notices")) throw Error("notice failed");
    return prepare.call(this, sql);
  });
}

it.each([false, true])(
  "keeps catch-up order after a failed judgment, excluded after a day %s",
  async (expired) => {
    const x = world();
    x.owner.mockReturnValue(null);
    const ana = await x.rip(T0 - 2, FROG);
    const ben = await x.rip(T0 - 1, FROG, false, BEN);
    const spy = noticeFault();
    try {
      await x.tick();
    } finally {
      spy.mockRestore();
    }
    expect(x.alert.mock.calls.map(([, detail]) => detail.purchase)).toEqual([ana.id]);
    x.restart();
    await x.tick();
    expect(feedOf(x).map((p) => p.sequence)).toEqual([null, null]);
    x.w.now += expired ? 86400000 : 10000;
    await x.tick();
    const db = snapshot(x);
    expect(db.prepare("SELECT purchase FROM firsts WHERE rule='character'").get()?.purchase).toBe(
      expired ? ben.id : ana.id,
    );
    if (expired)
      expect(db.prepare("SELECT reason FROM exclusions WHERE purchase=?").get(ana.id)?.reason).toBe(
        "judgment-failed",
      );
  },
);

it("never lets newer unresolved purchases extend a wait through a week", async () => {
  const x = world();
  const missing = new Set<string>();
  const get = x.purchases.get;
  vi.spyOn(x.purchases, "get").mockImplementation((id) => {
    const p = get(id);
    return p && missing.has(id) ? { ...p, cardName: null } : p;
  });
  for (let i = 0; i < 15; i++) {
    const delivered = ++x.w.now;
    await x.rip(delivered);
    missing.add((await x.rip(++x.w.now)).id);
    await x.tick();
    const pulls = feedOf(x);
    for (const p of pulls)
      if (i === 0 || x.w.now - p.deliveredAt >= 86400000) expect(p.sequence).not.toBeNull();
    x.w.now += 43200000;
  }
});
it("does not block on a known mint without a readable delivery time", async () => {
  const x = world();
  await x.rip(++x.w.now);
  await x.rip(++x.w.now);
  vi.spyOn(x.purchases, "get").mockImplementationOnce(() => {
    throw Error("no time");
  });
  await x.tick();
  expect(feedOf(x)[0].sequence).toBe(1);
});

it("serves live retries in due order alongside the oldest historical read under load", async () => {
  const x = world();
  const { id } = await x.rip(T0 - 1);
  const p = x.purchases.get(id),
    s = x.publicBinding(id);
  if (!p || !s) throw Error("delivery");
  const store = x.store();
  store.record(p, s, BEN, T0);
  for (let i = 1; i <= 8; i++) {
    const t = T0 + i * 31000;
    const add = (key: string) => store.record({ ...p, id: key, deliveredAt: t }, s, BEN, t);
    add(`${i}second`);
    add(`${i}first`);
    store.facts(`${i}first`, null, t);
    store.facts(`${i}second`, null, t + 1);
    for (let j = 0; j < 6; j++) add([i, j].join("-"));
    const rows = store.unread(t + 30001);
    expect(rows.map((r) => r.purchase)).toContain(id);
    expect(rows.filter((r) => r.retry > 0)[0]?.purchase).toBe(`${i}first`);
    for (const suffix of ["first", "second"]) store.facts(i + suffix, awardFacts(record, 70), t + 30001);
  }
});

it("reads once for display after giving up, even across restart", async () => {
  const x = world();
  x.owner.mockReturnValue(BEN);
  await x.rip(++x.w.now);
  x.card.mockResolvedValueOnce(null);
  await x.tick();
  x.w.now += 120000;
  await x.tick();
  const before = feedOf(x)[0];
  x.restart();
  x.card.mockResolvedValue({ ...record, itemName: "Updated name", frontImage: "https://img/2" });
  x.w.now += 30000;
  await x.tick();
  x.w.now += 60000;
  await x.tick();
  expect(x.card).toHaveBeenCalledTimes(2);
  expect(feedOf(x)[0]).toMatchObject({
    card: { name: "Updated name", imageUrl: "https://img/2" },
    facts: { grade: 10 },
    firsts: before.firsts,
    headline: before.headline,
  });
});

it("folds spaces out of franchise identity", async () => {
  const x = world();
  x.owner.mockReturnValue(BEN);
  for (const category of ["One Piece", "onePIECE"]) {
    await x.rip(++x.w.now);
    x.card.mockResolvedValueOnce({ category });
    await x.tick();
  }
  expect(awards(x)[0]).toEqual([]);
  expect(feedOf(x)[1].firsts.find((f) => f.rule === "franchise")).toMatchObject({
    subject: "onepiece",
    display: "One Piece",
  });
});
it("bounds and cleans every headline component and the whole line", async () => {
  const { headline } = await import("@/server/social/firsts");
  const danger = `@a\n https://bad\u0000${"x".repeat(400)}`;
  for (const rule of ["", "character", "franchise"]) {
    const words = headline(
      danger,
      danger,
      10,
      rule ? [{ rule, version: 1, starts: 12345678, subject: "ok", display: danger }] : [],
    );
    expect(words).not.toMatch(/@|:\/\/|\p{Cc}|\s{2}/u);
    expect(Array.from(words).length).toBeLessThanOrEqual(120);
    expect(words).toContain("…");
  }
});

it("keeps the first catch-up notice window and a monotonic floor across clock rollback", async () => {
  const x = world();
  await x.rip(T0 - 1000);
  x.card.mockResolvedValueOnce(null);
  await x.tick();
  x.w.now += 1800000;
  x.restart();
  const floor = x.w.now;
  x.w.now = T0 - 900000;
  x.restart();
  await x.tick();
  expect(x.store().state().started).toBe(floor);
  expect(feedOf(x)[0].sequence).toBe(1);
  expect(snapshot(x).prepare("SELECT count(*) AS n FROM notices").get()?.n).toBe(1);
});
it("recaptures the event target on every restart as the stream grows", async () => {
  const x = world();
  await x.tick();
  const { id } = await x.rip(++x.w.now);
  const last = vi.spyOn(x.purchases, "lastEvent");
  const events = vi.spyOn(x.purchases, "deliveryEvents");
  for (let i = 1; i <= 3; i++) {
    last.mockReturnValue(2 + i);
    events.mockReturnValue({ ids: i === 1 ? [id] : [], after: i });
    x.restart();
    expect(x.store().state().start_cursor).toBe(2 + i);
    await x.tick();
    expect(feedOf(x)[0].sequence).toBeNull();
  }
  events.mockReturnValue({ ids: [], after: 5 });
  await x.tick();
  expect(feedOf(x)[0].sequence).toBe(1);
});
it("uses only cutoff for expiry", () => {
  const db = snapshot(world());
  expect(
    db
      .prepare("PRAGMA table_info(pulls)")
      .all()
      .map((r) => r.name),
  ).not.toContain("deadline");
});

it("does not let an unending stream of live retries crowd out fresh reads", async () => {
  const x = world();
  const { id } = await x.rip(++x.w.now);
  const p = x.purchases.get(id),
    s = x.publicBinding(id);
  if (!p || !s) throw Error("delivery");
  const store = x.store();
  for (let j = 0; j < 8; j++) {
    const key = String(j);
    store.record({ ...p, id: key }, s, BEN, x.w.now);
    store.facts(key, null, x.w.now);
  }
  store.record(p, s, BEN, x.w.now + 30001);
  expect(store.unread(x.w.now + 30001).map((r) => r.purchase)).toContain(id);
});

it("freezes a notice's first catch-up instant through several long restarts", async () => {
  const x = world();
  const { id } = await x.rip(T0 - 100);
  x.card.mockResolvedValueOnce(null);
  await x.tick();
  x.w.now += 700000;
  x.restart();
  x.w.now += 700000;
  x.restart();
  await x.tick();
  expect(snapshot(x).prepare("SELECT purchase FROM notices").all()).toEqual([{ purchase: id }]);
});

it("does not keep retrying a failed display read", async () => {
  const x = world();
  await x.rip(++x.w.now);
  x.card.mockResolvedValue(null);
  await x.tick();
  x.w.now += 120001;
  await x.tick();
  x.restart();
  x.w.now += 30000;
  await x.tick();
  expect(x.card).toHaveBeenCalledTimes(2);
});

it("excludes a deferred catch-up judgment at one day before a late retry can overtake a waiting buyer", async () => {
  const x = world();
  x.owner.mockReturnValue(null);
  const a = await x.rip(T0 - 2, FROG);
  const b = await x.rip(T0 - 1, FROG, false, BEN);
  const fault = noticeFault();
  try {
    await x.tick();
  } finally {
    fault.mockRestore();
  }
  x.w.now += 86400000;
  x.restart();
  await x.tick();
  const db = snapshot(x);
  expect(db.prepare("SELECT purchase FROM exclusions").all()).toEqual([{ purchase: a.id }]);
  expect(db.prepare("SELECT purchase FROM firsts WHERE rule='pack'").get()?.purchase).toBe(b.id);
});

it("still schedules the display read if the final on-time request fails after cutoff", async () => {
  const x = world();
  await x.rip(++x.w.now);
  const wait = Promise.withResolvers<unknown>();
  x.card.mockReturnValueOnce(wait.promise);
  const tick = x.tick();
  x.w.now += 120001;
  wait.resolve(null);
  await tick;
  await x.tick();
  expect(x.card).toHaveBeenCalledTimes(2);
  expect(feedOf(x)[0].facts.grade).toBe(10);
});

it("persists the last purchase requiring a lookup through a growing queue", async () => {
  const x = world();
  const { id } = await x.rip(T0 - 1);
  const queue = (n: number) => Array.from({ length: 500 }, (_, i) => [n, i].join("-"));
  x.store().enqueue([id, ...queue(0)], x.store().state(), T0);
  await x.tick();
  expect(x.store().state().last_queued).toBe("0-499");
  x.restart();
  x.store().enqueue(queue(1), x.store().state(), T0);
  await x.tick();
  expect(feedOf(x)[0].sequence).toBe(1);
});

it.each([0, 2000])("gives Cal a turn after his own day when Ben is seen %i ms later", async (delay) => {
  const x = world();
  x.owner.mockReturnValue(null);
  const ana = await x.rip(T0 - 3, FROG);
  const cal = await x.rip(T0 - 1, FROG);
  if (delay) padPurchases(x, 498);
  const ben = await x.rip(T0 - 2, FROG, false, BEN);
  const prepare = DatabaseSync.prototype.prepare;
  const fault = vi.spyOn(DatabaseSync.prototype, "prepare").mockImplementation(function (
    this: DatabaseSync,
    sql: string,
  ) {
    if (sql.includes("INSERT INTO notices")) {
      const current = prepare.call(this, "SELECT purchase FROM judgments ORDER BY rowid DESC LIMIT 1").get();
      if (current?.purchase === ana.id || current?.purchase === ben.id) throw Error("notice failed");
    }
    return prepare.call(this, sql);
  });
  try {
    await x.tick();
    if (delay) {
      x.w.now += delay;
      await x.tick();
    }
    expect(feedOf(x).map((p) => p.sequence)).toEqual([null, null, null]);
    x.w.now = T0 + 86399999;
    await x.tick();
    expect(feedOf(x).map((p) => p.sequence)).toEqual([null, null, null]);
    x.w.now++;
    await x.tick();
    expect(feedOf(x).map((p) => p.sequence)).toEqual([1, null, null]);
  } finally {
    fault.mockRestore();
  }
  if (delay) {
    x.w.now += delay;
    await x.tick();
  }
  const db = snapshot(x);
  expect(db.prepare("SELECT purchase FROM firsts WHERE rule='pack'").get()?.purchase).toBe(cal.id);
  expect(db.prepare("SELECT purchase,seen FROM exclusions ORDER BY purchase").all()).toEqual(
    [ana.id, ben.id].sort().map((purchase) => ({ purchase, seen: T0 + (purchase === ben.id ? delay : 0) })),
  );
});

it("does not restart Ana's day when her owner resolves but her facts fail", async () => {
  const x = world();
  const ana = await x.rip(T0 - 2);
  const ben = await x.rip(T0 - 1);
  x.owner.mockReturnValueOnce(undefined).mockReturnValue(BEN);
  await x.tick();
  expect(feedOf(x)[0].sequence).toBeNull();
  x.w.now += 86400000;
  x.card.mockResolvedValue(null);
  await x.tick();
  expect(feedOf(x).map((p) => p.sequence)).toEqual([1, null]);
  const db = snapshot(x);
  expect(db.prepare("SELECT seen FROM pulls WHERE purchase=?").get(ana.id)?.seen).toBe(T0);
  expect(db.prepare("SELECT purchase FROM firsts WHERE rule='pack'").get()?.purchase).toBe(ben.id);
});

it("finishes the interrupted hourly sweep before judging row 1 ahead of row 1001", async () => {
  const x = world();
  x.owner.mockReturnValue(null);
  await x.tick();
  const ben = await x.rip(T0 - 1, FROG, false, BEN);
  padPurchases(x, 999);
  const ana = await x.rip(T0 - 2, FROG);
  x.w.now += 3600000;
  x.card.mockResolvedValueOnce(null);
  await x.tick();
  expect(x.store().state()).toMatchObject({ watermark: 500, sweep_end: 1001 });
  x.restart();
  x.w.now += 30000;
  await x.tick();
  expect(x.store().state().watermark).toBe(1000);
  expect(feedOf(x)[0].sequence).toBeNull();
  await x.tick();
  await x.tick();
  expect(x.store().state().sweep_end).toBeNull();
  const db = snapshot(x);
  expect(db.prepare("SELECT purchase FROM pulls ORDER BY sequence").all()).toEqual([
    { purchase: ana.id },
    { purchase: ben.id },
  ]);
  expect(db.prepare("SELECT purchase FROM firsts WHERE rule='pack'").get()?.purchase).toBe(ana.id);
});

it("keeps a failed catch-up judgment aside until the next turn even if another read is slow", async () => {
  const x = world();
  x.owner.mockReturnValue(null);
  await x.rip(T0 - 2, FROG);
  await x.rip(T0 - 1, FROG, false, BEN);
  const wait = Promise.withResolvers<unknown>();
  x.card.mockResolvedValueOnce(record).mockReturnValueOnce(wait.promise);
  const fault = noticeFault();
  const running = x.tick();
  await new Promise((resolve) => setImmediate(resolve));
  fault.mockRestore();
  x.w.now += 11000;
  wait.resolve(record);
  await running;
  expect(feedOf(x).map((p) => p.sequence)).toEqual([null, null]);
  await x.tick();
  expect(feedOf(x).map((p) => p.sequence)).toEqual([2, 1]);
});

function padPurchases(x: World, count: number) {
  x.purchases.unsafeExec(`WITH RECURSIVE seq(n) AS (VALUES(1) UNION ALL SELECT n+1 FROM seq WHERE n<${count})
 INSERT INTO purchases(id,network,wallet,created_at,hold,payment,signed_tx,signature,memo,updated_at,cause)
 SELECT n,'devnet','buyer',1,'void','paid','signed',n,n,1,'adopted' FROM seq;`);
}

async function interruptedInitialSweep() {
  const x = world();
  x.owner.mockReturnValue(null);
  const deliver = x.purchases.deliver;
  const delayed = vi.spyOn(x.purchases, "deliver").mockReturnValue(true);
  const ana = await x.rip(T0 - 2, FROG);
  padPurchases(x, 499);
  const ben = await x.rip(T0 - 1, FROG, false, BEN);
  await x.tick();
  expect(x.store().state()).toMatchObject({ watermark: 500, sweep_end: 501 });
  const calls = delayed.mock.calls.slice();
  delayed.mockRestore();
  return {
    x,
    ana,
    ben,
    deliverBoth() {
      for (const args of calls) expect(deliver(...args)).toBe(true);
    },
  };
}

it("drains deliveries behind the initial sweep on restart before awarding the first Pack", async () => {
  const { x, ana, ben, deliverBoth } = await interruptedInitialSweep();
  deliverBoth();
  const target = x.purchases.lastEvent();
  x.restart();
  await x.tick();
  expect(x.store().state().sweep_end).toBeNull();
  expect(feedOf(x)[0].sequence).toBeNull();
  expect(x.store().state().start_cursor).toBe(target);
  x.store().judge(x.w.now);
  expect(feedOf(x)[0].sequence).toBeNull();
  await x.rip(++x.w.now, FROG);
  x.restart();
  expect(x.store().state().start_cursor).toBe(x.purchases.lastEvent());
  await x.tick();
  const db = snapshot(x);
  expect(db.prepare("SELECT purchase FROM pulls ORDER BY sequence LIMIT 2").all()).toEqual([
    { purchase: ana.id },
    { purchase: ben.id },
  ]);
  expect(db.prepare("SELECT purchase FROM firsts WHERE rule='pack'").get()?.purchase).toBe(ana.id);
});

it("closes the judgment gate again when the purchase cursor rolls back during a run", async () => {
  const x = world();
  await x.rip(T0);
  await x.tick();
  expect(x.store().state().caught_up).toBe(1);
  const restored = x.store().state().cursor - 1;
  vi.spyOn(x.purchases, "lastEvent").mockReturnValue(restored);
  vi.spyOn(x.purchases, "deliveredIds").mockReturnValueOnce({
    ids: [],
    after: 500,
    until: 501,
    cursor: restored,
  });
  await x.tick();
  expect(x.store().state()).toMatchObject({ caught_up: 0, start_cursor: restored, sweep_end: 501 });
});

it("waits for events 1010 and 1011 after two restarts during the first sweep", async () => {
  const { x, ana, ben, deliverBoth } = await interruptedInitialSweep();
  const progress = { cursor: 509, watermark: 500, sweep_end: 501 };
  expect(x.store().state()).toMatchObject(progress);
  x.purchases.unsafeExec("UPDATE purchases SET version=version+1 WHERE id='1'");
  x.restart();
  expect(x.store().state()).toMatchObject({ ...progress, start_cursor: 510 });
  x.purchases.unsafeExec("UPDATE purchases SET version=version+1 WHERE card='none'");
  expect(x.purchases.lastEvent()).toBe(1009);
  deliverBoth();
  expect(x.purchases.deliveryEvents(1009, 500)).toEqual({ ids: [ana.id, ben.id], after: 1011 });
  x.restart();
  expect(x.store().state()).toMatchObject(progress);
  await x.tick();
  expect(x.store().state()).toMatchObject({ cursor: 509, sweep_end: null });
  await x.tick();
  expect(x.store().state().cursor).toBe(1009);
  expect(feedOf(x)[0].sequence).toBeNull();
  expect(x.store().state().start_cursor).toBe(1011);
  await x.tick();
  expect(x.store().state()).toMatchObject({ cursor: 1011, caught_up: 1 });
  const db = snapshot(x);
  expect(db.prepare("SELECT purchase FROM pulls ORDER BY sequence").all()).toEqual([
    { purchase: ana.id },
    { purchase: ben.id },
  ]);
  expect(db.prepare("SELECT purchase FROM firsts WHERE rule='pack'").get()?.purchase).toBe(ana.id);
});

it("opens judging against a shorter restored purchase file even with an unreached target", async () => {
  const x = world();
  await x.tick();
  await x.rip(++x.w.now);
  const backup = join(dirname(x.file), "shorter.sqlite");
  x.purchases.backup(backup);
  const restored = x.purchases.lastEvent();
  await x.rip(++x.w.now);
  x.restart();
  expect(x.store().state().start_cursor).toBeGreaterThan(restored);
  x.restart(undefined, backup);
  expect(x.store().state().start_cursor).toBe(restored);
  await x.tick();
  expect(x.store().state()).toMatchObject({ cursor: restored, caught_up: 1 });
  expect(feedOf(x).map((p) => p.sequence)).toEqual([1]);
});
