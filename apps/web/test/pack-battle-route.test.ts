import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { GET } from "@/app/api/rooms/route";
import type { Play, Room } from "@/lib/games/rooms";
import { boardStore } from "@/server/board";
import { validReserve } from "@/server/rooms/ask";
import home from "./fixtures/home/packs.json";
import { bonk, room as evidence, wif } from "./helpers/board";

const id = "d".repeat(64);
const code = "eionepiece_25";
const pack = { code, name: "Calm Sea", price: "25000000" };
const room: Room = {
  id,
  kind: "public",
  state: "finished",
  code,
  mint: bonk,
  cutoff: 0,
  terms: {
    mode: "battle",
    network: "devnet",
    version: 1,
    hash: "a".repeat(64),
    entry: "25000000",
    packs: [pack, pack],
  },
  seats: [
    { player: "Ana", mint: bonk },
    { player: "Ben", mint: wif },
  ],
};
const chain = vi.hoisted(() => ({ battle: undefined as unknown, down: false, room: false }));
vi.mock("@/server/packCatalogue", async (original) => ({
  ...(await original<typeof import("@/server/packCatalogue")>()),
  catalogueToSellFrom: async () => ({ ...home, at: Date.now() }),
}));
vi.mock("@/server/rooms/runtime", async (original) => {
  const real = await original<typeof import("@/server/rooms/runtime")>();
  return {
    ...real,
    roomMatching: () => (chain.room ? { read: () => ({ room }) } : real.roomMatching()),
  };
});
vi.mock("@/server/rooms/funded", () => ({
  withPlay: async (result: object) => result,
  fundedRooms: () => ({
    play: {
      async view() {
        if (chain.down) throw new Error("RPC down");
        return { battle: chain.battle } as Play;
      },
    },
  }),
}));
const gate = vi.hoisted(() => ({ battles: true }));
vi.mock("@/server/rooms/gate", async (original) => ({
  ...(await original<typeof import("@/server/rooms/gate")>()),
  get PACK_BATTLES_OPEN() {
    return gate.battles;
  },
}));
let dir: string;
beforeEach(() => {
  gate.battles = true;
  dir = mkdtempSync(join(tmpdir(), "battle-route-"));
  vi.stubEnv("ROOMS_DB_FILE", join(dir, "rooms.sqlite"));
  vi.stubEnv("BOARD_DB_FILE", join(dir, "board.sqlite"));
  Object.assign(chain, { battle: undefined, down: false, room: false });
});
afterEach(() => {
  boardStore()?.close();
  vi.unstubAllEnvs();
  rmSync(dir, { recursive: true, force: true });
});
const get = async (query: string) => (await GET(new Request(`https://kasor.test/api/rooms${query}`))).json();

it("offers a Pack Battle and a Mystery Pack Room for the same Pack", async () => {
  expect(await get("")).toEqual({ open: true, battles: true });
  expect((await get(`?pack=${code}&mode=battle`)).terms.mode).toBe("battle");
  expect((await get(`?pack=${code}`)).terms.mode).toBe("room");
});
it("answers that Battles are closed, and still offers the Mystery Pack Room for the same Pack", async () => {
  gate.battles = false;
  expect(await get("")).toEqual({ open: true, battles: false });
  expect(await get(`?pack=${code}&mode=battle`)).toMatchObject({ error: "RoomsClosed" });
  expect((await get(`?pack=${code}`)).terms.mode).toBe("room");
});
it("shows a finished Battle's result with what the chain says of it, and nothing while that cannot be read", async () => {
  chain.room = true;
  const game = { ...evidence(id), kind: "battle" as const, handoverMs: Date.now() };
  game.pulls.forEach((pull, i) => {
    pull.seat = i ? 1 : 0;
    pull.card = [bonk, wif][i];
  });
  boardStore()?.record(game);
  expect(await get(`?result=${id}`)).toEqual({ error: "ResultPending" });
  chain.down = true;
  expect(await get(`?result=${id}`)).toEqual({ error: "ResultPending" });
  chain.down = false;
  chain.battle = { winner: 1, values: ["18000000", "46000000"] };
  expect((await get(`?result=${id}&wallet=Ben`)).result).toMatchObject({
    mode: "battle",
    you: 1,
    battle: chain.battle,
    pulls: [
      { seat: 0, cents: 1800 },
      { seat: 1, cents: 4600 },
    ],
    delta: { state: "scored" },
  });
});
it("takes no other game's name in a request", () => {
  const ask = { kind: "public", mint: bonk, code, hash: "a".repeat(64) };
  expect([undefined, "battle", "room", 1].map((mode) => validReserve({ ...ask, mode }))).toEqual([
    true,
    true,
    false,
    false,
  ]);
});
