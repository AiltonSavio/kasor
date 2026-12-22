import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { address } from "@solana/kit";
import { beforeEach, expect, it, onTestFinished } from "vitest";
import type { Terms } from "@/lib/games/rooms";
import { gameSaleId } from "@/lib/games/saleSecret";
import { newestPull } from "@/server/checkout/gameSale";
import { createCheckoutSessions, sha256 } from "@/server/checkout/session";
import { type Game, openFundedRooms } from "@/server/rooms/records";
import { gameSales } from "@/server/rooms/sales";
import {
  ANA,
  BEN,
  CARD,
  current,
  delivered,
  FROG,
  ok,
  publicWorld,
  purchase,
  SALE_1,
  sale,
  T0,
  USDC,
} from "./helpers/checkout";

const ROOM = "22".repeat(32);
const LATER = "33".repeat(32);
const WIF = "EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm";
const OTHER_CARD = "CoREENxT6tW1HoK8ypY1SxRMZTcVPm7R94rH4PZNhX7d";
const pack = (code: string, price: string) => ({ code, name: code, price });
const terms: Terms = {
  network: "devnet",
  version: 1,
  mode: "room",
  packs: [pack("pokemon_25", "25000000"), pack("pokemon_50", "50000000")],
  entry: "37500000",
  hash: "a".repeat(64),
};
const ana = { player: ANA, mint: FROG };
const ben = { player: BEN, mint: WIF };
const win0 = {
  id: ROOM,
  seats: [ana, ben] as Game["seats"],
  card: CARD,
  slot: 1 as 0 | 1,
  seat: 0 as 0 | 1,
  holds: true,
};

let world: ReturnType<typeof setUp>;
function setUp() {
  const { w, depsOf } = publicWorld();
  const dir = mkdtempSync(join(tmpdir(), "game-sale-"));
  onTestFinished(() => rmSync(dir, { recursive: true, force: true }));
  const records = openFundedRooms({ file: join(dir, "funded.sqlite"), network: "devnet", now: () => w.now });
  onTestFinished(records.close);
  const deps = depsOf();
  const sales = gameSales(records, deps.store);
  const sessions = createCheckoutSessions({
    ...deps,
    purchaseOf: async (id) => (await sales.purchaseOf(id)) ?? w.purchases.get(id),
    purchaseWithCard: async (card) => {
      const id = await deps.purchaseWithCard(card);
      const bought = id ? w.purchases.get(id) : undefined;
      const pull = id && bought ? { id, at: bought.createdAt ?? 0, slot: null } : undefined;
      return newestPull(deps.store, card, pull, async () => undefined);
    },
  });
  /** A room's Pack gave a Card, and the program delivered it. `opened` is the Card the Vault named on opening. */
  async function win(over: Partial<typeof win0> & { at?: number; opened?: string } = {}) {
    const { id, seats, card, slot, seat, holds, at = T0, opened = card } = { ...win0, ...over };
    const game = records.game(id) ?? (await records.begin(id, { terms, seats }));
    await records.store.exclusive(game.room, () =>
      records.store.save(game.room, slot, {
        receipt: {
          card: address(opened),
          signature: "Open1",
          name: "Pikachu PSA 9",
          rarity: "Epic",
          cents: 92658,
        },
      }),
    );
    await sales.open({ game, slot, seat, card: address(card), holds, at });
    return gameSaleId(id, slot);
  }
  return { w, sessions, win, store: deps.store };
}
beforeEach(() => {
  world = setUp();
});
const pull = { wallet: ANA, pack: "pokemon_50", rarity: "Epic", insuredValue: 926.58 };
const originOf = async (card = CARD) => ok(await world.sessions.cardOrigin(card)).origin;
const cardsOf = async (wallet: string) => ok(await world.sessions.cardsOf(wallet)).cards;

it("names the token Ana played for on her Card, to anyone, and on her Cards alone", async () => {
  expect(await originOf()).toBeNull();
  const session = await world.win();
  const origin = { card: CARD, session, token: FROG, page: null };
  expect(await originOf()).toEqual({ ...origin, pull });
  expect(await cardsOf(ANA)).toEqual([origin]);
  expect(await cardsOf(BEN)).toEqual([]);
});

it("holds her Card as kept, with its Pack and name and no price she did not pay, and lists nothing as unfinished", async () => {
  const id = await world.win();
  expect(world.sessions.read(await current(world.sessions, id))).toMatchObject({
    kind: "public",
    state: "kept",
    wallet: ANA,
    destination: FROG,
    pack: { code: "pokemon_50", price: undefined },
    card: { address: CARD, name: "Pikachu PSA 9", imageUrl: null },
  });
  expect(ok(await world.sessions.ofWallet(ANA)).sessions).toEqual([]);
});

it("takes the sale her wallet signed, and nobody else's", async () => {
  const id = await world.win();
  world.w.sales.set("Bens", sale({ signers: [BEN], usdcChange: { [BEN]: 31_000_000n } }));
  expect(await world.sessions.reportSold(await current(world.sessions, id), "Bens", true)).toMatchObject({
    code: "SALE_NOT_THIS_WALLET",
  });
  world.w.sales.set(SALE_1, sale());
  await world.sessions.reportSold(await current(world.sessions, id), SALE_1, true);
  expect(world.sessions.read(await current(world.sessions, id))).toMatchObject({
    state: "sold",
    sale: { signature: SALE_1, amount: "31000000" },
  });
});

it("gives both Cards of a won Battle the winner's token", async () => {
  await world.win({ slot: 0, seat: 1 });
  await world.win({ slot: 1, seat: 1, card: OTHER_CARD });
  expect(await originOf()).toMatchObject({ token: WIF });
  expect(await originOf(OTHER_CARD)).toMatchObject({ token: WIF });
  expect(await cardsOf(BEN)).toHaveLength(2);
});

it("lets the newest pull of a Card decide, whether a room's or a Pack bought alone", async () => {
  const { w, win } = world;
  const bought = (createdAt: number) =>
    purchase({ payment: "paid", hold: "used", card: delivered, delivered: true, createdAt });
  w.purchases.set("before", bought(T0 - 1000));
  await win();
  expect(await originOf()).toMatchObject({ token: FROG });
  w.purchases.set("after", bought(T0 + 1000));
  expect(await originOf()).toBeNull();
  expect(await cardsOf(ANA)).toEqual([]);
  const session = await win({ id: LATER, seats: [{ ...ana, mint: WIF }, ben], at: T0 + 2000 });
  const newest = { card: CARD, session, token: WIF, page: null };
  expect(await originOf()).toEqual({ ...newest, pull });
  expect(await cardsOf(ANA)).toEqual([newest]);
});

it("refuses to sell an old pull once the Card was pulled again", async () => {
  const old = await world.win();
  await world.win({ id: LATER, at: T0 + 2000 });
  world.w.sales.set(SALE_1, sale());
  expect(await world.sessions.reportSold(await current(world.sessions, old), SALE_1, true)).toMatchObject({
    code: "SESSION_ENDED",
  });
});

it("opens one checkout however often the handover is seen", async () => {
  const id = await world.win();
  const before = await current(world.sessions, id);
  await world.win();
  expect((await current(world.sessions, id)).s).toEqual(before.s);
});

it("takes the secret whose hash came with her signed Entry", async () => {
  const id = await world.win({ seats: [{ ...ana, sale: sha256("hers") }, ben] });
  expect((await current(world.sessions, id)).s).toMatchObject({ secretHash: sha256("hers") });
});

it("sells the Card the program delivered when the Vault's answer named another or was lost", async () => {
  const id = await world.win({ opened: OTHER_CARD });
  // What the Vault said of another Card is not said of this one.
  expect(await originOf()).toEqual({
    card: CARD,
    session: id,
    token: FROG,
    page: null,
    pull: { wallet: ANA, pack: "pokemon_50" },
  });
  expect(await originOf(OTHER_CARD)).toBeNull();
  expect(world.sessions.read(await current(world.sessions, id))).toMatchObject({
    card: { address: CARD, name: "Card", imageUrl: null },
  });
});

it("names no token for a Seat played for SOL or USDC, also when the same Card was won for a token before", async () => {
  const old = await world.win();
  for (const [i, mint] of ["So11111111111111111111111111111111111111112", USDC].entries()) {
    const seats = [{ ...ana, mint }, ben];
    const session = await world.win({ id: `${i + 4}`.repeat(64), seats, at: T0 + 2000 + i });
    const origin = { card: CARD, session, token: null, page: null };
    expect(await originOf()).toEqual({ ...origin, pull });
    expect(await cardsOf(ANA)).toEqual([origin]);
  }
  world.w.sales.set(SALE_1, sale());
  expect(await world.sessions.reportSold(await current(world.sessions, old), SALE_1, true)).toMatchObject({
    code: "SESSION_ENDED",
  });
});

it("names no token for a Card its Player had sent to another wallet", async () => {
  await world.win();
  await world.win({ id: LATER, at: T0 + 2000, holds: false });
  expect(await originOf()).toMatchObject({ token: null });
});

it("answers for a whole Card address alone", async () => {
  await world.win();
  expect(await originOf(CARD.slice(1))).toBeNull();
});

it("adds nothing to the tokens' Pack counts or to what a page's owner is owed", async () => {
  await world.win();
  expect(await world.sessions.discovery()).toEqual([]);
  expect(await world.sessions.ownerRecord()).toEqual([]);
});

it("orders a Purchase by when its Card landed, not by when a late repair saved it", async () => {
  await world.win();
  const store = world.store;
  const repaired = { id: "repaired", at: T0 + 3_600_000, slot: 7 };
  expect(await newestPull(store, CARD, repaired, async () => T0 - 1_000)).toMatch(/^room:/);
  expect(await newestPull(store, CARD, repaired, async () => T0 + 1_000)).toBe("repaired");
  // The chain's answer is missing: the saved time is the best there is.
  expect(await newestPull(store, CARD, repaired, async () => undefined)).toBe("repaired");
  expect(await newestPull(store, OTHER_CARD, repaired, () => Promise.reject(new Error("asked")))).toBe(
    "repaired",
  );
});
