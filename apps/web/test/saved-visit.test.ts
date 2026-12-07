import { address } from "@solana/kit";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { CardInfo } from "../src/lib/cardInfo";
import type { BulkBuyback, OwnedCard } from "../src/lib/cards";
import {
  buybacksRead,
  cardInfoRead,
  cardLoanRead,
  cardPictureRead,
  loansRead,
  ownedCardsRead,
} from "../src/lib/data/cards";
import { newDataClient } from "../src/lib/data/client";
import { marketListRead } from "../src/lib/data/markets";
import { packListRead } from "../src/lib/data/packs";
import { restoreSavedVisit, saveVisit, shownFromSavedCopy } from "../src/lib/data/savedVisit";
import { claimRead, usdcRead } from "../src/lib/data/wallet";
import type { OpenLoan } from "../src/lib/loans";
import type { Pack } from "../src/lib/packs";

const ANA = "4swUjH2vW5yQxVv9bW6mY1bP6C3mQ1Ea2R7x8Z5TKWhR";
const BEN = "6QSroYNs2J3m3AiN4urVqUseFGMxmsyvbCBeoLYSgMjD";
const LOANED = "BYbbpywfd3AuB98Djq1zqz2rbCHYiLKM6hG84pNoCe1z";
const HELD = "Ck24TLt6CTpYRxnw9E1kzDibNXJuhyoJR6gPiKscs4Rs";
const NOW = Date.UTC(2026, 11, 7, 12);

const pack = { code: "pokemon_25", price: 25 } as unknown as Pack;
const loan = {
  address: address("DApmD54mytd2rJ8G3Yj9bBj8fw14Acqp1NMq11BwjfTh"),
  state: "drawn",
  standard: "core",
  card: address(LOANED),
  player: address(ANA),
  loanNumber: 3n,
  principal: 20_000_000n,
  fee: 200_000n,
  floor: 0n,
  windowEnd: 1n,
  deadline: 1_800_000_000n,
  depositedAt: 1n,
  drawnAt: 1n,
  recoveryAt: 0n,
} satisfies OpenLoan;
const held: OwnedCard = {
  address: address(HELD),
  owner: address(ANA),
  name: "Pikachu",
  uri: "u",
  standard: "core",
  borrowable: true,
};
const offers = new Map<string, BulkBuyback>([
  [LOANED, { available: true, price: 150_000_000n, expiresAt: new Date(NOW + 60_000) }],
  [HELD, { available: false }],
]);
const info: CardInfo = {
  standard: "core",
  borrowable: true,
  address: LOANED,
  name: "Shanks",
  imageUrl: "https://example.com/shanks.webp",
  owner: undefined,
};

/** A device's localStorage. */
function device() {
  const items = new Map<string, string>();
  return {
    items,
    getItem: (key: string) => items.get(key) ?? null,
    setItem: (key: string, value: string) => void items.set(key, value),
    removeItem: (key: string) => void items.delete(key),
  };
}

/** Ana's last visit as the cache held it: the pack and market lists, her Cards, Loans and balances. */
function anaVisit() {
  const client = newDataClient();
  const at = { updatedAt: NOW - 60_000 };
  client.setQueryData(packListRead().queryKey, [pack], at);
  client.setQueryData(marketListRead().queryKey, { markets: [] }, at);
  client.setQueryData(loansRead(ANA).queryKey, [loan], at);
  client.setQueryData(ownedCardsRead(ANA).queryKey, [held], at);
  client.setQueryData(buybacksRead([LOANED, HELD]).queryKey, offers, at);
  client.setQueryData(cardInfoRead(LOANED, ANA).queryKey, info, at);
  client.setQueryData(cardPictureRead(held).queryKey, "https://example.com/pikachu.webp", at);
  client.setQueryData(usdcRead(ANA).queryKey, 12_340_000n, at);
  client.setQueryData(claimRead(ANA).queryKey, 0n, at);
  client.setQueryData(cardLoanRead(LOANED).queryKey, loan, at);
  return client;
}

beforeEach(() => vi.useFakeTimers({ now: NOW, toFake: ["Date"] }));
afterEach(() => vi.useRealTimers());

it("shows Ana her last visit on the next one: the lists, her Cards and Loans, and her balances", () => {
  const store = device();
  saveVisit(anaVisit(), store, { version: "v1", owner: ANA });

  const next = newDataClient();
  restoreSavedVisit(next, store, { version: "v1", owner: ANA });

  expect(next.getQueryData(packListRead().queryKey)).toEqual([pack]);
  expect(next.getQueryData(marketListRead().queryKey)).toEqual({ markets: [] });
  expect(next.getQueryData(loansRead(ANA).queryKey)).toEqual([loan]);
  expect(next.getQueryData(ownedCardsRead(ANA).queryKey)).toEqual([held]);
  expect(next.getQueryData(buybacksRead([LOANED, HELD]).queryKey)).toEqual(offers);
  expect(next.getQueryData(cardInfoRead(LOANED, ANA).queryKey)).toEqual(info);
  expect(next.getQueryData(cardPictureRead(held).queryKey)).toBe("https://example.com/pikachu.webp");
  expect(next.getQueryData(usdcRead(ANA).queryKey)).toBe(12_340_000n);
  // Kept with the time it was read, so the screens refresh it.
  expect(next.getQueryState(usdcRead(ANA).queryKey)?.dataUpdatedAt).toBe(NOW - 60_000);
});

it("marks what came from the saved copy until it is read again", () => {
  const store = device();
  saveVisit(anaVisit(), store, { version: "v1", owner: ANA });
  const next = newDataClient();
  restoreSavedVisit(next, store, { version: "v1", owner: ANA });

  expect(shownFromSavedCopy(next, usdcRead(ANA).queryKey)).toBe(true);
  vi.setSystemTime(NOW + 1000);
  next.setQueryData(usdcRead(ANA).queryKey, 9_000_000n);
  expect(shownFromSavedCopy(next, usdcRead(ANA).queryKey)).toBe(false);
  expect(shownFromSavedCopy(newDataClient(), usdcRead(ANA).queryKey)).toBe(false);
});

it("never saves a Loan's own record, which its screen reads for debt and Deadline", () => {
  const store = device();
  saveVisit(anaVisit(), store, { version: "v1", owner: ANA });
  expect([...store.items.values()].join()).not.toContain(JSON.stringify(cardLoanRead(LOANED).queryKey));

  const next = newDataClient();
  restoreSavedVisit(next, store, { version: "v1", owner: ANA });
  expect(next.getQueryData(cardLoanRead(LOANED).queryKey)).toBeUndefined();
});

it("gives Ben none of Ana's copy, and drops it from the device", () => {
  const store = device();
  saveVisit(anaVisit(), store, { version: "v1", owner: ANA });

  const ben = newDataClient();
  restoreSavedVisit(ben, store, { version: "v1", owner: BEN });

  expect(ben.getQueryData(packListRead().queryKey)).toEqual([pack]);
  expect(ben.getQueryData(loansRead(ANA).queryKey)).toBeUndefined();
  expect(ben.getQueryData(cardInfoRead(LOANED, ANA).queryKey)).toBeUndefined();
  expect(ben.getQueryData(buybacksRead([LOANED, HELD]).queryKey)).toBeUndefined();
  expect(ben.getQueryData(cardPictureRead(held).queryKey)).toBeUndefined();
  expect([...store.items.values()].join()).not.toContain(ANA);
});

it("saves no wallet's Cards with no wallet, and saving Ben's leaves nothing of Ana's", () => {
  const store = device();
  const client = anaVisit();
  saveVisit(client, store, { version: "v1", owner: ANA });
  saveVisit(client, store, { version: "v1", owner: undefined });
  expect([...store.items.values()].join()).not.toContain(ANA);

  saveVisit(client, store, { version: "v1", owner: ANA });
  saveVisit(client, store, { version: "v1", owner: BEN });
  const saved = [...store.items.values()].join();
  expect(saved).not.toContain(ANA);
  expect(saved).not.toContain(LOANED);
});

it("discards a copy an older version of the app saved, without reading it", () => {
  const store = device();
  saveVisit(anaVisit(), store, { version: "v1", owner: ANA });

  const next = newDataClient();
  restoreSavedVisit(next, store, { version: "v2", owner: ANA });

  expect(next.getQueryData(packListRead().queryKey)).toBeUndefined();
  expect(next.getQueryData(loansRead(ANA).queryKey)).toBeUndefined();
  expect(store.items.size).toBe(0);
});

it("discards a copy it cannot read", () => {
  const store = device();
  store.setItem("kasor:saved:shared", "{not json");
  restoreSavedVisit(newDataClient(), store, { version: "v1", owner: ANA });
  expect(store.items.size).toBe(0);
});

it("draws the saved copy but reads afresh for anything that asks, within its lifetime too", async () => {
  const store = device();
  saveVisit(anaVisit(), store, { version: "v1", owner: ANA });
  vi.setSystemTime(NOW - 30_000); // a reload half a minute after the save: within the record's 5 minutes
  const next = newDataClient();
  restoreSavedVisit(next, store, { version: "v1", owner: ANA });

  const now = { ...info, owner: address(BEN) };
  const read = await next.fetchQuery({ ...cardInfoRead(LOANED, ANA), queryFn: async () => now });
  expect(read.owner).toBe(BEN);
  const list = await next.fetchQuery({ ...packListRead(), queryFn: async () => [] });
  expect(list).toEqual([]);
});

it("saves no Buyback Price a Card's own screen would sell at, nor balances other than USDC", () => {
  const client = anaVisit();
  client.setQueryData(["card", LOANED, "buyback"], offers.get(LOANED), { updatedAt: NOW - 60_000 });
  const store = device();
  saveVisit(client, store, { version: "v1", owner: ANA });
  const next = newDataClient();
  restoreSavedVisit(next, store, { version: "v1", owner: ANA });
  expect(next.getQueryData(["card", LOANED, "buyback"])).toBeUndefined();
  expect(next.getQueryData(claimRead(ANA).queryKey)).toBeUndefined();
});

it("keeps the newest answer of each read when two tabs save, whichever saves last", () => {
  const store = device();
  const fresh = anaVisit();
  fresh.setQueryData(ownedCardsRead(ANA).queryKey, [held], { updatedAt: NOW - 1000 });
  const older = anaVisit();
  older.setQueryData(ownedCardsRead(ANA).queryKey, [], { updatedAt: NOW - 120_000 });
  older.setQueryData(usdcRead(ANA).queryKey, 1n, { updatedAt: NOW - 500 });

  saveVisit(fresh, store, { version: "v1", owner: ANA });
  saveVisit(older, store, { version: "v1", owner: ANA });

  const next = newDataClient();
  restoreSavedVisit(next, store, { version: "v1", owner: ANA });
  expect(next.getQueryData(ownedCardsRead(ANA).queryKey)).toEqual([held]);
  expect(next.getQueryData(usdcRead(ANA).queryKey)).toBe(1n);
  expect(next.getQueryData(cardPictureRead(held).queryKey)).toBe("https://example.com/pikachu.webp");
});
