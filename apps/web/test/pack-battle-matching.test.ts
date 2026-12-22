import { randomBytes } from "node:crypto";
import { afterEach, expect, it } from "vitest";
import type { Finish } from "@/lib/games/board";
import type { Reserve } from "@/lib/games/rooms";
import type { Pack } from "@/lib/packs";
import { openMatching } from "@/server/rooms/matching";
import home from "./fixtures/home/packs.json";

const bonk = "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263";
const wif = "EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm";
const code = "eionepiece_25";
const closing: (() => void)[] = [];
afterEach(() => {
  for (const close of closing.splice(0)) close();
});
type Ask = Partial<Reserve> & { kind: Reserve["kind"]; id?: string; secret?: string; again?: string };
async function setup() {
  const paid = new Set<string>();
  const finished = new Map<string, Finish>();
  const state = { open: true };
  const m = openMatching({
    network: "devnet",
    file: ":memory:",
    now: () => 0,
    randomBytes,
    catalog: async () => home.packs as Pack[],
    identity: async () => true,
    funded: (id) => paid.has(id) && !finished.has(id),
    finish: (id) => finished.get(id),
    battles: () => state.open,
  });
  closing.push(m.close);
  const battle = (await m.mine(code, undefined, "battle")).terms;
  const room = (await m.mine(code)).terms;
  if (!battle || !room) throw new Error("No terms");
  const hashes = { battle: battle.hash, room: room.hash };
  async function pay(wallet: string, ask: Ask, mint = bonk) {
    const hash = hashes[ask.mode ?? (ask.kind === "public" ? "room" : "battle")];
    const input = { mint, code, hash, ...ask, wallet } as Reserve & { wallet: string };
    const to = await m.offer(input);
    if ("error" in to) return to;
    const taken = await m.take(input, to);
    if (taken.room) paid.add(taken.room.id);
    return { ...taken, secret: to.secret, kind: to.kind };
  }
  return { m, battle, room, pay, finished, state };
}
const open = { kind: "public", mode: "battle" } as const;

it("offers the same $25 Pack twice for its own price, apart from the Mystery Pack Room's terms", async () => {
  const { battle, room } = await setup();
  expect(battle).toMatchObject({
    mode: "battle",
    entry: "25000000",
    packs: [
      { code, price: "25000000" },
      { code, price: "25000000" },
    ],
  });
  expect(room.mode).toBe("room");
  expect(room.hash).not.toBe(battle.hash);
});
it("offers a Battle on a Pack bought back below its insured value, and none above $250", async () => {
  const { m } = await setup();
  expect((home.packs as Pack[]).find((p) => p.code === "pokemon_25")?.buybackPct).toBeLessThan(100);
  expect((await m.mine("pokemon_25", undefined, "battle")).terms).toMatchObject({ entry: "25000000" });
  const dear = (home.packs as Pack[]).find((p) => p.price > 250);
  expect(await m.mine(dear?.code ?? "", undefined, "battle")).toEqual({ error: "PackUnavailable" });
});
it("offers a $50 Pack twice for its own price", async () => {
  const { m } = await setup();
  expect((await m.mine("eionepiece_50", undefined, "battle")).terms).toMatchObject({
    entry: "50000000",
    packs: [{ price: "50000000" }, { price: "50000000" }],
  });
});
it("queues Battles apart from Mystery Pack Rooms for the same Pack", async () => {
  const { pay } = await setup();
  const ana = await pay("Ana", open);
  const ben = await pay("Ben", { kind: "public" });
  const cat = await pay("Cat", open, wif);
  expect(ana).toMatchObject({ kind: "open", room: { terms: { mode: "battle" } } });
  expect(ben).toMatchObject({ kind: "open", room: { terms: { mode: "room" } } });
  expect(cat).toMatchObject({ kind: "join", room: { seats: [{ player: "Ana" }, { player: "Cat" }] } });
});
it("shows a Player with a Seat in each game the one they asked for", async () => {
  const { m, pay } = await setup();
  await pay("Ana", open);
  expect((await m.mine(code, "Ana")).room).toBeUndefined();
  await pay("Ana", { kind: "public" });
  expect((await m.mine(code, "Ana")).room?.terms.mode).toBe("room");
  expect((await m.mine(code, "Ana", "battle")).room?.terms.mode).toBe("battle");
});
it("joins a friend's Battle from its link alone, and rematches as a Battle", async () => {
  const { m, pay, finished } = await setup();
  const made = await pay("Ana", { kind: "private", mode: "battle" });
  if (!("room" in made) || !made.room) throw new Error("No room");
  const { id } = made.room;
  const joined = await pay("Ben", { kind: "invite", id, secret: made.secret });
  expect(joined).toMatchObject({ kind: "join", room: { id, terms: { mode: "battle" } } });
  expect(await m.inspect(id, "Ben")).toMatchObject({ pricesChanged: false });
  finished.set(id, { state: "delivered", at: 1 });
  expect((await m.again(id, "Ana")).terms?.mode).toBe("battle");
  const next = await pay("Ana", { kind: "again", again: id });
  expect(next).toMatchObject({ kind: "open", room: { terms: { mode: "battle" } } });
  expect(await pay("Ben", { kind: "again", again: id })).toMatchObject({ kind: "join" });
});
it("takes no new Battle while they are closed, and leaves a paid one and Mystery Pack Rooms alone", async () => {
  const { m, pay, state } = await setup();
  const made = await pay("Ana", { kind: "private", mode: "battle" });
  if (!("room" in made) || !made.room) throw new Error("No room");
  const { id } = made.room;
  state.open = false;
  expect(await m.mine(code, "Ben", "battle")).toEqual({ error: "RoomsClosed" });
  expect(await pay("Ben", open)).toMatchObject({ error: "RoomsClosed" });
  expect(await pay("Ben", { kind: "invite", id, secret: made.secret })).toMatchObject({
    error: "RoomsClosed",
  });
  const { battle } = await setup();
  const old = { kind: "public", mode: "battle", mint: bonk, code, hash: battle.hash, wallet: "Ben" } as const;
  expect(await m.reserve(old)).toEqual({ error: "RoomsClosed" });
  expect((await m.mine(code, "Ana", "battle")).room?.id).toBe(id);
  expect(await pay("Ben", { kind: "public" })).toMatchObject({ kind: "open" });
});
