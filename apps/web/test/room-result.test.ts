import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { generateKeyPairSigner, type KeyPairSigner, signBytes } from "@solana/kit";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { GET as report } from "@/app/api/internal/rooms/route";
import { GET, POST } from "@/app/api/rooms/route";
import { toBase64 } from "@/lib/base64";
import type { GameEvidence } from "@/lib/games/board";
import { boardStore } from "@/server/board";
import home from "./fixtures/home/packs.json";
import { bonk, room as evidence, wif } from "./helpers/board";

vi.mock("@/server/tokenPack/runtime", () => ({
  tokenCoinGecko: () => ({
    market: async () => ({ market: { symbol: "BONK", decimals: 5, priceUsd: 0.00001 }, readAt: Date.now() }),
  }),
}));
vi.mock("@/server/packCatalogue", () => ({ catalogueToSellFrom: async () => ({ ...home, at: Date.now() }) }));
const url = "https://kasor.test/api/rooms";
const cards = [bonk, wif];
const code = "eionepiece_25";
let visitor = 0;
const headers = () => ({ "x-real-ip": String(visitor) });
const get = async (query = "") => (await GET(new Request(url + query, { headers: headers() }))).json();
const post = async (data: unknown) =>
  (await POST(new Request(url, { method: "POST", body: JSON.stringify(data), headers: headers() }))).json();
async function sign(player: KeyPairSigner, input: object) {
  const wallet = player.address;
  const payload = JSON.stringify(input);
  const asked = await post({ wallet, payload });
  if (!asked.message) return asked;
  const signature = toBase64(
    await signBytes(player.keyPair.privateKey, new TextEncoder().encode(asked.message)),
  );
  return post({ wallet, payload, message: asked.message, signature });
}
let dir: string;
beforeEach(() => {
  visitor++;
  dir = mkdtempSync(join(tmpdir(), "room-result-"));
  vi.stubEnv("ROOMS_DB_FILE", join(dir, "rooms.sqlite"));
  vi.stubEnv("BOARD_DB_FILE", join(dir, "board.sqlite"));
  vi.stubEnv("TOKEN_PACK_ORIGIN", "https://kasor.test");
});
afterEach(() => {
  boardStore()?.close();
  vi.unstubAllEnvs();
  rmSync(dir, { recursive: true, force: true });
});
/** Ana's private room for BONK, joined by Ben from her link. */
async function invited() {
  const [ana, ben] = await Promise.all([generateKeyPairSigner(), generateKeyPairSigner()]);
  const { terms } = await get(`?pack=${code}`);
  const ask = { action: "reserve-room", code, mint: bonk, hash: terms.hash };
  const made = await sign(ana, { ...ask, kind: "private" });
  const { room } = await sign(ben, { ...ask, kind: "invite", id: made.room.id, secret: made.secret });
  return { ana, ben, ask, id: room.id as string, secret: made.secret as string };
}
/** The Assignment gave Ana the $50 Pack and Ben the $25 one. */
function finished(id: string, change: (g: GameEvidence) => void = () => {}) {
  const game = { ...evidence(id), handoverMs: Date.now() };
  game.pulls.forEach((p, i) => {
    p.card = cards[i];
    p.mint = bonk;
    p.symbol = "BONK";
    p.seat = i ? 0 : 1;
  });
  change(game);
  boardStore()?.record(game);
  return game;
}

it("a shared result shows both Cards, whose they are and what BONK gained, and nothing that lets anyone in", async () => {
  const { ana, ben, id, secret } = await invited();
  expect(await get(`?result=${id}`)).toEqual({ error: "ResultPending" });
  const game = finished(id);
  const { result } = await get(`?result=${id}`);
  expect(result).toMatchObject({
    id,
    code,
    finish: "delivered",
    seats: [
      { player: ana.address, mint: bonk },
      { player: ben.address, mint: bonk },
    ],
    pulls: [
      { pack: 0, seat: 1, card: game.pulls[0].card, cents: 1800 },
      { pack: 1, seat: 0, card: game.pulls[1].card, cents: 4600 },
    ],
    delta: { state: "scored", rows: [{ symbol: "BONK", added: 6400 }] },
  });
  expect(result.you).toBeUndefined();
  expect((await get(`?result=${id}&wallet=${ben.address}`)).result.you).toBe(1);
  const said = JSON.stringify([result, await get(`?id=${id}`)]);
  expect(said).not.toContain(secret);
  expect(said).not.toMatch(/order|reservation|invite/);
});
it("opening the shared result takes no seat and leaves no trace in the room", async () => {
  const { id } = await invited();
  finished(id);
  const stranger = await generateKeyPairSigner();
  const before = await get(`?id=${id}`);
  for (let i = 0; i < 3; i++) await get(`?result=${id}&wallet=${stranger.address}`);
  expect(await get(`?id=${id}`)).toEqual(before);
  expect(await get(`?again=${id}&wallet=${stranger.address}`)).toEqual({ error: "NotYourRoom" });
});
it("each wallet signs for the rematch, which has its own id", async () => {
  const { ana, ben, ask, id } = await invited();
  const again = { ...ask, kind: "again", again: id };
  expect(await sign(ana, again)).toEqual({ error: "ResultPending" });
  finished(id);
  const first = await sign(ana, again);
  expect(first.room).toMatchObject({ state: "waiting", seats: [{ player: ana.address }] });
  expect(first.room.id).not.toBe(id);
  expect(first.secret).toBeUndefined();
  expect(await get(`?again=${id}&wallet=${ben.address}`)).toMatchObject({
    room: { id: first.room.id, state: "waiting" },
    again: { you: { player: ben.address }, rival: { player: ana.address } },
  });
  expect((await sign(ben, again)).room).toMatchObject({ id: first.room.id, state: "reserved" });
  expect(await sign(await generateKeyPairSigner(), again)).toEqual({ error: "NotYourRoom" });
});
it("a value nobody has verified is not shown, and a Card of unknown Seat is given to nobody", async () => {
  const { id } = await invited();
  finished(id, (g) => {
    g.pulls[0].checkedCents = null;
    for (const p of g.pulls) delete p.seat;
  });
  const { result } = await get(`?result=${id}`);
  expect(result.pulls.map((p: { cents: number | null }) => p.cents)).toEqual([null, 4600]);
  expect(result.pulls.some((p: object) => "seat" in p)).toBe(false);
  expect(result.delta).toMatchObject({ state: "pending", reason: "value" });
});
it("two different mints tell the Seats apart on their own", async () => {
  const [ana, wil] = await Promise.all([generateKeyPairSigner(), generateKeyPairSigner()]);
  const { terms } = await get(`?pack=${code}`);
  const ask = { action: "reserve-room", kind: "public", code, hash: terms.hash };
  const { room } = await sign(ana, { ...ask, mint: bonk });
  await sign(wil, { ...ask, mint: wif });
  finished(room.id, (g) => {
    g.pulls[0].mint = wif;
    g.pulls[1].mint = bonk;
    for (const p of g.pulls) delete p.seat;
  });
  const { result } = await get(`?result=${room.id}`);
  expect(result.pulls.map((p: { seat?: number }) => p.seat)).toEqual([1, 0]);
});
it("an unknown or malformed result says so", async () => {
  expect(await get(`?result=${"0".repeat(64)}`)).toEqual({ error: "RoomMissing" });
  expect(await get("?result=x")).toEqual({ error: "RoomMissing" });
});
it("the operator reads the measures with the key; a visitor and a bad event get nothing", async () => {
  const read = (key?: string) =>
    report(
      new Request("https://kasor.test/api/internal/rooms", {
        headers: key ? { authorization: `Bearer ${key}` } : {},
      }),
    );
  expect((await read("k")).status).toBe(404);
  vi.stubEnv("CHECKOUT_RECORD_KEY", "k");
  expect((await read("other")).status).toBe(401);
  const { ben, id, secret } = await invited();
  await post({ event: "games", mint: bonk });
  await post({ event: "games", mint: bonk, test: true });
  await post({ event: "games", mint: "not a mint" });
  await post({ event: "invite", id, secret, wallet: ben.address });
  await post({ event: "invite", id, secret: "guess" });
  await post({ event: "invite", id, secret });
  finished(id);
  const answer = await (await read("k")).json();
  expect(answer.real).toMatchObject({
    visits: 1,
    invites: { anonymous: 1, opened: 1, completed: 1 },
    paths: { private: { created: 1, filled: 1, delivered: 1 } },
  });
  expect(answer.test.visits).toBe(1);
  expect(JSON.stringify(answer)).not.toContain(ben.address);
});
