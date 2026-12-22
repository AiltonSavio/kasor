import { randomBytes } from "node:crypto";
import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, expect, it } from "vitest";
import type { Finish } from "@/lib/games/board";
import { measure } from "@/lib/games/measures";
import type { RoomResult } from "@/lib/games/rooms";
import type { Pack } from "@/lib/packs";
import { openMatching } from "@/server/rooms/matching";
import home from "./fixtures/home/packs.json";

const bonk = "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263";
const wif = "EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm";
const code = "eionepiece_25";
const packs = home.packs.filter((p) => [code, "eionepiece_50"].includes(p.code)) as Pack[];
function required<T>(value: T | undefined): T {
  if (value === undefined) throw new Error("Missing room data");
  return value;
}
function bindingOf(proposal: object) {
  if ("binding" in proposal) return String(proposal.binding);
  throw new Error("No room was proposed");
}
const close: (() => void)[] = [];
afterEach(() => {
  for (const f of close.splice(0)) f();
});

/** Ana (BONK) and Wil (his own mint) in one public room that has been played. */
async function played(mint = wif) {
  let time = 0;
  let catalog = packs;
  const finished = new Map<string, Finish>();
  const paid = new Set<string>();
  const returned = new Set<string>();
  const m = openMatching({
    network: "devnet",
    file: ":memory:",
    now: () => time,
    randomBytes,
    catalog: async () => catalog,
    identity: async () => true,
    finish: (id) => finished.get(id),
    funded: (id) => paid.has(id),
    returned: (id) => returned.has(id),
  });
  close.push(m.close);
  const terms = required((await m.mine(code)).terms);
  const publicly = (wallet: string, seat: string, hash = terms.hash) =>
    m.reserve({ wallet, mint: seat, code, hash, kind: "public" });
  const first = required((await publicly("Ana", bonk)).room).id;
  await publicly("Wil", mint);
  async function again(
    wallet: string,
    seat: string,
    hash = terms.hash,
    previous = first,
  ): Promise<RoomResult> {
    const input = { wallet, mint: seat, code, hash, kind: "again", again: previous } as const;
    const proposal = await m.propose(input);
    if ("error" in proposal) return proposal;
    const [ids, generation] = proposal.binding.split(":");
    const [target, id] = ids.split("/");
    return m.reserve(input, { target, id: id ?? target, generation: Number(generation) });
  }
  return {
    m,
    first,
    terms,
    publicly,
    paid,
    returned,
    again,
    finish: (id = first) => finished.set(id, { state: "delivered", at: time }),
    advance: (ms: number) => {
      time += ms;
    },
    raise: async () => {
      catalog = packs.map((p) => ({ ...p, price: p.price + 1 }));
      return required((await m.again(first, "Wil")).terms).hash;
    },
  };
}

it.each([wif, bonk])(
  "a rematch is a new room where each Player keeps the mint they had (%s)",
  async (mint) => {
    const { again, first, finish } = await played(mint);
    finish();
    const ana = required((await again("Ana", bonk)).room);
    expect(ana.id).not.toBe(first);
    expect(ana).toMatchObject({ state: "waiting", kind: "private", mine: { index: 0 } });
    const wil = required((await again("Wil", mint)).room);
    expect(wil.id).toBe(ana.id);
    expect(wil.state).toBe("reserved");
    expect(wil.seats).toEqual([
      { player: "Ana", mint: bonk },
      { player: "Wil", mint },
    ]);
  },
);
it("refuses a rematch of an unfinished or unknown room, from a stranger, or under another mint", async () => {
  const { again, finish, terms } = await played();
  expect(await again("Ana", bonk)).toEqual({ error: "ResultPending" });
  finish();
  expect(await again("Ben", bonk)).toEqual({ error: "NotYourRoom" });
  expect(await again("Ana", wif)).toEqual({ error: "WrongMint" });
  expect(await again("Ana", bonk, terms.hash, "0".repeat(64))).toEqual({ error: "RoomMissing" });
});
it("no public match, invitation or other wallet can take the second seat of a rematch", async () => {
  const { again, publicly, finish, m, terms } = await played();
  finish();
  const { room, secret } = await again("Ana", bonk);
  const id = required(room).id;
  expect(secret).toBeUndefined();
  expect((await publicly("Ben", bonk)).room?.id).not.toBe(id);
  for (const guess of ["", "0".repeat(32)])
    expect(
      await m.reserve({
        wallet: "Cat",
        mint: bonk,
        code,
        hash: terms.hash,
        kind: "invite",
        id,
        secret: guess,
      }),
    ).toEqual({ error: "BadInvite" });
  expect(m.read(id).room?.seats).toHaveLength(1);
});
it("two Players who sign Play again at once meet in one room", async () => {
  const { finish, m, first, terms } = await played();
  finish();
  const ask = (wallet: string, mint: string) =>
    ({ wallet, mint, code, hash: terms.hash, kind: "again", again: first }) as const;
  const asks = [ask("Ana", bonk), ask("Wil", wif)];
  const signed = await Promise.all(asks.map((a) => m.propose(a)));
  const rooms = await Promise.all(
    asks.map((a, i) => {
      const [ids, generation] = bindingOf(signed[i]).split(":");
      const [target, id] = ids.split("/");
      return m.reserve(a, { target, id: id ?? target, generation: Number(generation) });
    }),
  );
  expect(rooms[0].room?.id).toBe(rooms[1].room?.id);
  expect(rooms.map((r) => r.room?.state).sort()).toEqual(["reserved", "waiting"]);
});
it("a rematch takes today's price: an old hash is refused and a stale rematch is not joined", async () => {
  const { again, finish, raise, terms } = await played();
  finish();
  const stale = required((await again("Ana", bonk)).room);
  const now = await raise();
  expect(now).not.toBe(terms.hash);
  expect((await again("Wil", wif)).error).toBe("TermsChanged");
  const fresh = required((await again("Wil", wif, now)).room);
  expect(fresh.id).not.toBe(stale.id);
  expect(BigInt(fresh.terms.entry)).toBeGreaterThan(BigInt(terms.entry));
});
it("reading a rematch says who sits where and what the last entry was, and changes nothing", async () => {
  const { again, finish, first, m, terms } = await played();
  expect(await m.again(first, "Ana")).toEqual({ error: "ResultPending" });
  finish();
  const seats = { id: first, entry: terms.entry };
  const ana = { player: "Ana", mint: bonk };
  const wil = { player: "Wil", mint: wif };
  expect(await m.again(first, "Ana")).toEqual({ terms, again: { ...seats, you: ana, rival: wil } });
  expect(await m.again(first)).toEqual({ error: "NotYourRoom" });
  expect(await m.again(first, "Ben")).toEqual({ error: "NotYourRoom" });
  const { room } = await again("Ana", bonk);
  const offered = await m.again(first, "Wil");
  expect(offered).toMatchObject({ room: { id: room?.id }, again: { ...seats, you: wil, rival: ana } });
  expect(offered.room?.mine).toBeUndefined();
});
it("a finished room frees its Players for the next one, and an unfinished one does not", async () => {
  const { publicly, first, finish } = await played();
  expect((await publicly("Ana", bonk)).room?.id).toBe(first);
  finish();
  expect((await publicly("Ana", bonk)).room?.id).not.toBe(first);
});
it("a seat held elsewhere for the same Packs is never passed off as the rematch", async () => {
  const { again, publicly, finish } = await played();
  finish();
  await publicly("Ana", bonk);
  expect(await again("Ana", bonk)).toEqual({ error: "AlreadyReserved" });
});
it("a signature that names an older next room is refused once the other Player has opened one", async () => {
  const { again, finish, m, first, terms, advance } = await played();
  finish();
  const early = { wallet: "Ana", mint: bonk, code, hash: terms.hash, kind: "again", again: first } as const;
  const [id] = bindingOf(await m.propose(early)).split(":");
  // The shared next id lapses while Ana is still looking at her wallet.
  advance(120_000);
  const { room } = await again("Wil", wif);
  expect(room?.id).not.toBe(id);
  expect(await m.reserve(early, { id, generation: 0 })).toEqual({ error: "RoomChanged" });
});
it("a finished room says so after its cutoff, and nobody can leave it", async () => {
  const { m, first, finish, advance } = await played();
  finish();
  advance(3_600_000);
  expect(m.read(first, "Ana").room).toMatchObject({ state: "finished" });
  expect(m.read(first, "Ana").room?.mine).toBeUndefined();
});
it("a version 1 file keeps its rooms, gains the measures and leaves a copy to go back to", async () => {
  const dir = mkdtempSync(join(tmpdir(), "rooms-v1-"));
  const file = join(dir, "rooms.sqlite");
  const open = () =>
    openMatching({
      network: "devnet",
      file,
      now: () => 5,
      randomBytes,
      catalog: async () => packs,
      identity: async () => true,
    });
  try {
    const m = open();
    const { terms } = await m.mine(code);
    const ask = { wallet: "Ana", mint: bonk, code, hash: required(terms).hash, kind: "public" } as const;
    const id = required((await m.reserve(ask)).room).id;
    m.close();
    const old = new DatabaseSync(file);
    old.exec(
      "DROP TABLE facts; DROP TABLE joins; DROP TABLE opens; DROP TABLE visits; PRAGMA user_version=1",
    );
    old.close();
    const after = open();
    expect(after.read(id, "Ana").room?.mine).toEqual({ index: 0 });
    expect((await after.reserve({ ...ask, wallet: "Wil", mint: wif })).room?.state).toBe("reserved");
    after.close();
    open().close();
    expect(readdirSync(dir).filter((f) => f.startsWith("rooms.sqlite.v1."))).toHaveLength(1);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

it("counts Ana's invitation, Ben's first game and their rematch once each, whatever they reload", async () => {
  const { m, terms, advance, finish, again } = await played();
  const mint = bonk;
  const ask = { mint, code, hash: terms.hash };
  for (let i = 0; i < 3; i++) m.visited(bonk, false);
  const made = await m.reserve({ ...ask, wallet: "Bea", kind: "private" });
  const id = required(made.room).id;
  const secret = required(made.secret);
  // A guessed link counts nothing. The host's own look and a reload are not new Players.
  m.opened({ id, secret: "0".repeat(32), wallet: "Spy" }, false);
  m.opened({ id, secret }, false);
  m.opened({ id, secret, wallet: "Bea" }, false);
  for (let i = 0; i < 3; i++) m.opened({ id, secret, wallet: "Ben" }, false);
  advance(120_000);
  for (let i = 0; i < 2; i++) await m.reserve({ ...ask, wallet: "Ben", kind: "invite", id, secret });
  finish(id);
  const { room } = await again("Bea", bonk, terms.hash, id);
  await again("Ben", bonk, terms.hash, id);
  advance(60_000);
  finish(required(room).id);
  advance(86_400_000);
  const report = measure(m.facts(), 86_580_000);
  expect(report.visits).toBe(3);
  expect(report.invites).toEqual({ anonymous: 1, opened: 1, completed: 1 });
  expect(report.paths.private).toMatchObject({ created: 1, filled: 1, delivered: 1, fill: { ms: 120_000 } });
  expect(report.paths.again).toMatchObject({ created: 1, delivered: 1 });
  expect(report.rematches).toEqual({ rooms: 1, pairs: 1, again: 1, open: 0 });
  expect(JSON.stringify(m.facts())).not.toContain(secret);
});
it("an invited Player whose opening was never reported is still counted from the signed seat", async () => {
  const { m, terms, finish } = await played();
  const ask = { mint: bonk, code, hash: terms.hash };
  const made = await m.reserve({ ...ask, wallet: "Bea", kind: "private" });
  const id = required(made.room).id;
  await m.reserve({ ...ask, wallet: "Ben", kind: "invite", id, secret: required(made.secret) });
  finish(id);
  expect(measure(m.facts(), 1).invites).toEqual({ anonymous: 0, opened: 1, completed: 1 });
});
it("keeps how a Player came when the host leaves and another invited Player takes the seat", async () => {
  const { m, terms } = await played();
  const ask = { mint: bonk, code, hash: terms.hash };
  const made = await m.reserve({ ...ask, wallet: "Bea", kind: "private" });
  const id = required(made.room).id;
  const link = { ...ask, kind: "invite", id, secret: required(made.secret) } as const;
  await m.reserve({ ...link, wallet: "Ben" });
  m.leave({
    id,
    wallet: "Bea",
    mint: bonk,
    seat: required(m.leaveBinding({ id, wallet: "Bea", mint: bonk })),
  });
  await m.reserve({ ...link, wallet: "Cat" });
  const fact = m.facts().rooms.find((r) => r.id === id);
  expect(fact?.seats.map((s) => s.player)).toEqual(["Ben", "Cat"]);
  expect(fact?.joins.map((j) => [j.player, j.how])).toEqual([
    ["Bea", "host"],
    ["Ben", "invited"],
    ["Cat", "invited"],
  ]);
});
it("a reservation signed as test traffic moves its room out of the real numbers", async () => {
  const { m, terms, first } = await played();
  const ask = { mint: bonk, code, hash: terms.hash, kind: "public", test: true } as const;
  await m.reserve({ ...ask, wallet: "Bot" });
  expect(measure(m.facts(), 1).paths.public.created).toBe(1);
  expect(measure(m.facts(), 1, true).paths.public.created).toBe(1);
  expect(
    m
      .facts()
      .rooms.find((r) => r.id === first)
      ?.joins.every((j) => !j.test),
  ).toBe(true);
});

it("a link to an older game of the pair leads to the same rematch as the latest one", async () => {
  const { again, first, finish, m, terms } = await played();
  finish();
  await again("Ana", bonk);
  const second = required((await again("Wil", wif)).room).id;
  finish(second);
  expect((await m.again(first, "Wil")).again?.id).toBe(second);
  const ana = required((await again("Ana", bonk, terms.hash, second)).room);
  const wil = required((await again("Wil", wif, terms.hash, first)).room);
  expect(wil).toMatchObject({ id: ana.id, state: "reserved" });
  expect(m.facts().rooms.find((r) => r.id === ana.id)?.previous).toBe(second);
});
it("a finished room cannot be left, so its Players keep their rematch", async () => {
  const { first, finish, m } = await played();
  const seat = { id: first, wallet: "Wil", mint: wif };
  const binding = required(m.leaveBinding(seat));
  finish();
  expect(m.leave({ ...seat, seat: binding })).toEqual({ error: "RoomChanged" });
  expect((await m.again(first, "Ana")).again?.rival).toEqual({ player: "Wil", mint: wif });
});
it("a rematch read by its own id still says who it is held for, to its two Players only", async () => {
  const { again, first, finish, m } = await played();
  finish();
  const { id } = required((await again("Ana", bonk)).room);
  expect((await m.inspect(id, "Ana")).again).toMatchObject({ id: first, rival: { player: "Wil" } });
  expect((await m.inspect(id, "Wil")).again).toMatchObject({ id: first, rival: { player: "Ana" } });
  expect((await m.inspect(id, "Ben")).again).toBeUndefined();
  expect((await m.inspect(first, "Ana")).again).toBeUndefined();
});
it("after a server stop, two payments for the rematch meet in the newer room and not the abandoned one", async () => {
  const { m, first, terms, finish, paid, advance } = await played();
  finish();
  const asked = (wallet: string, mint: string) =>
    ({ wallet, mint, code, hash: terms.hash, kind: "again", again: first }) as const;
  const [ana, wil] = [asked("Ana", bonk), asked("Wil", wif)];
  const offered = async (input: typeof ana | typeof wil) => {
    const offer = await m.offer(input);
    if ("error" in offer) throw new Error(offer.error);
    return offer;
  };
  // The server stopped after Ana's payment took its Seat and before it was saved.
  const lost = required((await m.take(ana, await offered(ana))).room).id;
  advance(180_000);
  const [hers, his] = [await offered(ana), await offered(wil)];
  expect([hers.kind, his.kind]).toEqual(["open", "open"]);
  expect((await m.take(wil, his)).room?.id).toBe(his.id);
  expect(await m.take(ana, hers)).toMatchObject({ error: "HostPaying" });
  paid.add(his.id);
  const joined = await offered(ana);
  expect(joined).toMatchObject({ id: his.id, kind: "join" });
  expect(his.id).not.toBe(lost);
  expect((await m.take(ana, joined)).room?.seats.map((s) => s.player)).toEqual(["Wil", "Ana"]);
});
it("tells a wallet the game it is in, then for a day that it ended, and nobody else's", async () => {
  const { m, first, finish, advance } = await played();
  expect(m.playing("Ana")).toMatchObject([{ id: first, state: "reserved", mine: { index: 0 } }]);
  expect(m.playing("Wil")).toMatchObject([{ id: first, mine: { index: 1 } }]);
  expect(m.playing("Ben")).toEqual([]);
  finish();
  expect(m.playing("Ana")).toMatchObject([{ id: first, state: "finished" }]);
  advance(24 * 60 * 60_000 + 1);
  expect(m.playing("Ana")).toEqual([]);
});
it("forgets a room whose time ran out, and keeps one that was paid for however long it takes", async () => {
  const { m, first, paid, advance } = await played();
  advance(60 * 60_000);
  expect(m.playing("Ana")).toEqual([]);
  paid.add(first);
  expect(m.playing("Ana")).toMatchObject([{ id: first }]);
});
it("tells a Player nobody joined that their Entry is back, for a day", async () => {
  const { m, first, paid, returned, advance } = await played();
  paid.add(first);
  advance(60 * 60_000);
  m.release(first);
  paid.delete(first);
  returned.add(first);
  expect(m.playing("Ana")).toMatchObject([{ id: first, state: "expired" }]);
  advance(24 * 60 * 60_000);
  expect(m.playing("Ana")).toEqual([]);
});
it("counts the day from a game's end, not from its start", async () => {
  const { m, first, paid, finish, advance } = await played();
  paid.add(first);
  advance(30 * 60 * 60_000);
  finish();
  expect(m.playing("Ana")).toMatchObject([{ id: first, state: "finished" }]);
});
