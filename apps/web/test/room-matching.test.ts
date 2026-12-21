import { randomBytes } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, expect, it, vi } from "vitest";
import type { Pack } from "@/lib/packs";
import { openCheckoutStore } from "@/server/checkout/store";
import { openReferralStore } from "@/server/referrals/store";
import { openMatching } from "@/server/rooms/matching";
import home from "./fixtures/home/packs.json";

function required<T>(value: T | undefined): T {
  if (value === undefined) throw new Error("Missing reservation data");
  return value;
}
const bonk = "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263";
const wif = "EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm";
const code = "eionepiece_25";
const packs = home.packs.filter((p) => [code, "eionepiece_50", "eionepiece_100"].includes(p.code)) as Pack[];
const close: (() => void)[] = [];
afterEach(() => {
  for (const f of close.splice(0)) f();
  vi.unstubAllEnvs();
});
async function setup(version = 1, network: "devnet" | "mainnet" = "devnet") {
  let time = 0,
    catalog = packs;
  const m = openMatching({
    network,
    file: ":memory:",
    now: () => time,
    randomBytes,
    catalog: async () => catalog,
    identity: async (mint: string) => {
      if (mint === wif || mint === bonk) return true;
      if (mint.startsWith("So")) throw new Error("offline");
      return false;
    },
    version,
  });
  close.push(m.close);
  const terms = required((await m.mine(code)).terms);
  const reserve = (wallet: string, mint = bonk, extra = {}) =>
    m.reserve({ wallet, mint, code, hash: terms.hash, kind: "public", ...extra });
  const invite = async () => {
    const { room, secret } = await reserve("Ana", bonk, { kind: "private" });
    expect(required(room).id).toMatch(/^[a-f0-9]{64}$/);
    expect(secret).toMatch(/^[a-f0-9]{32}$/);
    return { kind: "invite", id: required(room).id, secret };
  };
  const leave = (id: string, wallet = "Ana", mint = bonk) =>
    m.leave({ id, wallet, mint, seat: required(m.leaveBinding({ id, wallet, mint })) });
  return {
    m,
    reserve,
    invite,
    leave,
    terms,
    advance: (ms: number) => {
      time += ms;
    },
    change: () => {
      catalog = packs.map((p) => ({ ...p, price: p.price + 1 }));
    },
  };
}
it("a BONK invitation seats Ben as BONK only and no read returns the secret", async () => {
  const { m, invite, reserve, leave } = await setup();
  const link = await invite();
  expect(await reserve("Ben", wif, link)).toMatchObject({ error: "WrongMint" });
  expect(await reserve("Ben", bonk, { ...link, secret: "0".repeat(32) })).toMatchObject({
    error: "BadInvite",
  });
  const joined = await reserve("Ben", bonk, link);
  expect(joined.room?.seats.map((s) => s.mint)).toEqual([bonk, bonk]);
  for (const result of [
    joined,
    m.read(link.id),
    await m.mine(code, "Ana"),
    await reserve("Ana", bonk, link),
  ]) {
    expect(JSON.stringify(result)).not.toContain(link.secret);
    expect(result).not.toHaveProperty("secret");
  }
  expect(leave(link.id).room?.seats[0].player).toBe("Ben");
  expect((await reserve("Wil", bonk, link)).room?.state).toBe("reserved");
});
it.each([wif, bonk])("public BONK pairing preserves each page including same mint %s", async (mint) => {
  const { reserve, m } = await setup();
  const a = await reserve("Ana");
  const b = await reserve("Wil", mint);
  expect(b.room?.id).toBe(a.room?.id);
  expect(b.room?.seats.map((s) => s.mint)).toEqual([bonk, mint]);
  expect(m.read(required(a.room).id, "Ben").room?.mine).toBeUndefined();
  expect((await m.mine(code, "Ana")).room?.mine).toEqual(a.room?.mine);
});
it("two concurrent private joins leave the loser RoomFull and a switched wallet unseated", async () => {
  const { m, reserve, invite } = await setup();
  const link = await invite();
  const results = await Promise.all(["Ben", "Wil"].map((w) => reserve(w, bonk, link)));
  expect(results.filter((r) => r.room?.mine)).toHaveLength(1);
  expect(results.filter((r) => r.error === "RoomFull")).toHaveLength(1);
  expect(m.read(link.id, "Other").room?.mine).toBeUndefined();
});
it("two concurrent public joins open one new room and a second tab never duplicates a live seat", async () => {
  const { reserve } = await setup();
  const [a, b] = await Promise.all([reserve("Ana"), reserve("Ana", wif)]);
  expect(b.room).toEqual(a.room);
  const results = await Promise.all([reserve("Ben"), reserve("Wil")]);
  expect(results.map((r) => r.room?.state).sort()).toEqual(["reserved", "waiting"]);
  expect((await reserve("Ana", bonk, { kind: "private" })).room?.mine).toEqual(a.room?.mine);
});
it("leave before join cancels, join before leave preserves the remaining seat and rejects stale leave", async () => {
  const { invite, reserve, leave, m } = await setup();
  const link = await invite();
  expect(leave(link.id).room?.state).toBe("cancelled");
  expect((await reserve("Ben", bonk, link)).error).toBe("Cancelled");
  const fresh = await invite();
  expect(fresh.secret).not.toBe(link.secret);
  const seat = required(m.leaveBinding({ id: fresh.id, wallet: "Ana", mint: bonk }));
  await reserve("Ben", bonk, fresh);
  expect(leave(fresh.id).room?.state).toBe("waiting");
  await reserve("Ana", bonk, fresh);
  expect(m.leave({ id: fresh.id, wallet: "Ana", mint: bonk, seat }).error).toBe("SeatChanged");
  expect(m.read(fresh.id).room?.seats.map((s) => s.player)).toEqual(["Ben", "Ana"]);
});
it("expires a private link at 60 minutes and public and both reserved at ten minutes", async () => {
  const { invite, reserve, m, advance } = await setup();
  const link = await invite();
  const pub = await reserve("Wil");
  advance(600000);
  expect(m.read(required(pub.room).id).room?.state).toBe("expired");
  advance(3000000);
  expect((await reserve("Ben", bonk, link)).error).toBe("Expired");
  const fresh = await invite();
  await reserve("Ben", bonk, fresh);
  advance(600000);
  expect((await m.mine(code, "Ana")).room).toBeUndefined();
  expect(m.read(fresh.id).room?.state).toBe("expired");
});
it("network, version, ordered pairs and private invitations cannot cross match", async () => {
  const { reserve, terms, m, invite, change } = await setup();
  expect(terms.entry).toBe("37500000");
  for (const other of [await setup(2), await setup(1, "mainnet")]) {
    expect((await reserve("Ana", bonk, { hash: other.terms.hash })).error).toBe("TermsChanged");
  }
  const link = await invite();
  const a = await reserve("Ben");
  expect(a.room?.id).not.toBe(link.id);
  expect((await reserve("Ben", bonk, link)).error).toBe("AlreadyReserved");
  const next = "eionepiece_50";
  const second = required((await m.mine(next)).terms);
  expect(second.entry).toBe("75000000");
  expect((await reserve("Wil", wif, { code: next, hash: second.hash })).room?.state).toBe("waiting");
  change();
  const refusal = await reserve("Jen");
  expect(refusal.error).toBe("TermsChanged");
  expect(refusal.terms?.hash).not.toBe(terms.hash);
  expect((await reserve("Jen", bonk, { ...link, hash: required(refusal.terms).hash })).error).toBe(
    "TermsChanged",
  );
  expect(m.read(link.id).room?.seats).toHaveLength(1);
});
it("fills the oldest compatible public room first even after a leave", async () => {
  const { reserve, leave, advance } = await setup();
  const a = await reserve("Ana");
  await reserve("Ben");
  advance(10);
  await reserve("Wil");
  leave(required(a.room).id);
  expect((await reserve("Jen")).room?.id).toBe(a.room?.id);
});
it("a later visit, referral or edited link cannot rewrite seats or write referral, fee or Owner share records", async () => {
  const dir = mkdtempSync(join(tmpdir(), "room-records-"));
  try {
    const file = join(dir, "referrals.sqlite"),
      checkout = join(dir, "checkout.sqlite");
    vi.stubEnv("REFERRAL_DB_FILE", file);
    vi.stubEnv("CHECKOUT_DB_FILE", checkout);
    openReferralStore({ network: "devnet", file }).close();
    openCheckoutStore({ network: "devnet", file: checkout }).close();
    const snapshot = () => [file, checkout].map((f) => readFileSync(f));
    const before = snapshot();
    const { reserve, leave, m } = await setup();
    expect((await reserve("Ana", "bad")).error).toBe("InvalidMint");
    const a = await reserve("Ana", bonk, { ref: "a" });
    await reserve("Ben", wif, { owner: "Ana" });
    await reserve("Ana", wif, { ref: "b" });
    await reserve("Ben", bonk, { destination: bonk });
    expect(m.read(required(a.room).id).room?.seats).toEqual([
      { player: "Ana", mint: bonk },
      { player: "Ben", mint: wif },
    ]);
    leave(required(a.room).id);
    expect(snapshot()).toEqual(before);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
it.each(["private", "public"])(
  "keeps the original %s waiting cutoff and expires immediately on a late leave",
  async (kind) => {
    const { invite, reserve, leave, advance } = await setup();
    const link = kind === "private" ? await invite() : { id: required((await reserve("Ana")).room).id };
    const end = kind === "private" ? 3600000 : 600000;
    advance(end - 1000);
    await reserve("Ben", bonk, link);
    expect(leave(link.id, "Ben").room?.cutoff).toBe(end);
    expect((await reserve("Ben", bonk, link)).room?.cutoff).toBe(end - 1000 + 600000);
    advance(1001);
    expect(leave(link.id, "Ben").room?.state).toBe("expired");
  },
);
it("refuses the System Program and failed identity reads by name", async () => {
  const { reserve } = await setup();
  expect((await reserve("Ana", "1".repeat(32))).error).toBe("NotToken");
  expect((await reserve("Ana", "So11111111111111111111111111111111111111112")).error).toBe(
    "IdentityUnavailable",
  );
});
it("unsigned reads expose only the seat index and reconnect to stored prices after catalog changes", async () => {
  const { m, reserve, change, leave, terms } = await setup();
  const room = required((await reserve("Ana")).room);
  change();
  const restored = await m.mine(code, "Ana");
  expect(restored.room?.terms).toEqual(terms);
  expect(restored.pricesChanged).toBe(true);
  expect(m.read(room.id, "Ana").room?.mine).toEqual({ index: 0 });
  expect(leave(room.id).room?.state).toBe("cancelled");
});
it("reads derive expiry under another writer without modifying rows and mutations prune proposals", async () => {
  const dir = mkdtempSync(join(tmpdir(), "rooms-")),
    file = join(dir, "rooms.sqlite");
  let at = 0;
  const m = openMatching({
    network: "devnet",
    file,
    now: () => at,
    randomBytes,
    catalog: async () => packs,
    identity: async () => true,
  });
  const db = new DatabaseSync(file);
  try {
    const hash = required((await m.mine(code)).terms).hash;
    const input = { wallet: "Ana", mint: bonk, kind: "public" as const, hash, code };
    const room = required((await m.reserve(input)).room);
    await m.propose(input);
    at = 600000;
    db.exec("BEGIN IMMEDIATE");
    expect(m.read(room.id).room?.state).toBe("expired");
    expect((await m.mine(code, "Ana")).room).toBeUndefined();
    expect(db.prepare("SELECT state FROM rooms").get()?.state).toBe("waiting");
    db.exec("COMMIT");
    await m.reserve(input);
    expect(db.prepare("SELECT count(*) AS n FROM proposals").get()?.n).toBe(0);
  } finally {
    db.close();
    m.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
it("the host leaving keeps the private link's original end and refuses the next join as Expired", async () => {
  const { invite, reserve, leave, advance } = await setup();
  const link = await invite();
  advance(50 * 60000);
  expect((await reserve("Ben", bonk, link)).room?.state).toBe("reserved");
  advance(5 * 60000);
  expect(leave(link.id).room).toMatchObject({ state: "waiting", cutoff: 60 * 60000 });
  advance(45 * 60000);
  expect((await reserve("Wil", bonk, link)).error).toBe("Expired");
});
