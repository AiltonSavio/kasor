import {
  dehydrate,
  hashKey,
  hydrate,
  type Query,
  type QueryClient,
  type QueryKey,
} from "@tanstack/react-query";
import { walletKey } from "./client";

/**
 * The last visit, saved on the device and shown on the next one while each read refreshes (the spec's table "How stale
 * may a screen be"). Two slots: the reads every visitor shares (the pack and market lists), and one wallet's Cards, Loans
 * and balances, with the owner it belongs to. Only the reads named here are saved. A Loan's own record, which its screen
 * reads for debt and Deadline, a quote and anything an action signs are never saved.
 */
export const SAVED_SHARED = "kasor:saved:shared";
export const SAVED_WALLET = "kasor:saved:wallet";

/** The build that saves; set by `next.config.ts` for each build. */
export const SAVED_VERSION = process.env.NEXT_PUBLIC_APP_BUILD ?? "development";

export type SavedStore = Pick<Storage, "getItem" | "setItem" | "removeItem">;
/** `version` names the build that saves: a copy from another one is discarded. `owner` is the wallet shown now. */
export type SavedVisitOptions = { version: string; owner: string | undefined };

type Slot = { version: string; owner?: string; state: unknown };

const SHARED_SUBJECTS = new Set(["packs", "markets", "world-markets"]);
const WALLET_PARTS = new Set(["loans", "owned", "sales", "usdc", "sol", "claim"]);

const isShared = (key: QueryKey) => key.length === 1 && SHARED_SUBJECTS.has(key[0] as string);

/** The wallet's own reads, and the records and prices of the Cards its Loans and wallet hold. */
function walletPart(owner: string, cards: ReadonlySet<string>) {
  return (key: QueryKey): boolean => {
    const [subject, first, part, viewer] = key;
    if (subject === "wallet") return first === owner && key.length === 3 && WALLET_PARTS.has(part as string);
    if (subject === "buybacks") return key.length > 1 && key.slice(1).every((c) => cards.has(c as string));
    if (subject !== "card" || !cards.has(first as string)) return false;
    if (part === "info") return viewer === owner && key.length === 4;
    return (part === "picture" || part === "buyback") && key.length === 3;
  };
}

/** The Cards of the owner's Loans and wallet, from the reads that list them. */
function cardsOf(owner: string, listed: (key: QueryKey) => unknown): Set<string> {
  const loans = listed([...walletKey(owner), "loans"]);
  const owned = listed([...walletKey(owner), "owned"]);
  return new Set([
    ...(Array.isArray(loans) ? loans.map((l: { card: string }) => l.card) : []),
    ...(Array.isArray(owned) ? owned.map((c: { address: string }) => c.address) : []),
  ]);
}

/** JSON with the values the reads hold that JSON lacks: bigint, Map and Date. */
const encode = (value: unknown) =>
  JSON.stringify(value, function (this: Record<string, unknown>, key, v) {
    const raw = this[key];
    if (typeof raw === "bigint") return { $bigint: raw.toString() };
    if (raw instanceof Map) return { $map: [...raw] };
    if (raw instanceof Date) return { $date: raw.getTime() };
    return v;
  });
const decode = (text: string) =>
  JSON.parse(text, (_, v) => {
    if (v && typeof v === "object" && !Array.isArray(v)) {
      if (typeof v.$bigint === "string") return BigInt(v.$bigint);
      if (Array.isArray(v.$map)) return new Map(v.$map);
      if (typeof v.$date === "number") return new Date(v.$date);
    }
    return v;
  });

function write(store: SavedStore, name: string, slot: Slot | undefined) {
  try {
    if (slot) store.setItem(name, encode(slot));
    else store.removeItem(name);
  } catch {
    // A full or refused store saves nothing: a half-written copy is never left behind.
    try {
      store.removeItem(name);
    } catch {}
  }
}

const saved = (client: QueryClient, keep: (key: QueryKey) => boolean) =>
  dehydrate(client, {
    shouldDehydrateQuery: (query: Query) => query.state.status === "success" && keep(query.queryKey),
  });

/** Saves the shared reads and the owner's, replacing the last copy; with no owner, no wallet's copy is kept. */
export function saveVisit(client: QueryClient, store: SavedStore, { version, owner }: SavedVisitOptions) {
  write(store, SAVED_SHARED, { version, state: saved(client, isShared) });
  if (!owner) return write(store, SAVED_WALLET, undefined);
  const cards = cardsOf(owner, (key) => client.getQueryData(key));
  write(store, SAVED_WALLET, { version, owner, state: saved(client, walletPart(owner, cards)) });
}

/** Removes the wallet's saved copy: on Disconnect, or when another wallet is chosen. */
export function forgetSavedWallet(store: SavedStore) {
  write(store, SAVED_WALLET, undefined);
}

/** When each client took its saved copy: an answer older than that came from it. */
const restoredAt = new WeakMap<QueryClient, number>();

function read(store: SavedStore, name: string, version: string): Slot | undefined {
  try {
    const text = store.getItem(name);
    if (text === null) return undefined;
    const slot = decode(text) as Slot;
    if (slot?.version === version && slot.state) return slot;
  } catch {}
  write(store, name, undefined);
  return undefined;
}

/** A slot's reads that `keep` allows, into the cache. A read the cache holds a newer answer for keeps it. */
function restore(client: QueryClient, slot: Slot, keep: (key: QueryKey) => boolean) {
  const state = slot.state as ReturnType<typeof dehydrate>;
  hydrate(client, { mutations: [], queries: state.queries.filter((q) => keep(q.queryKey)) });
}

/**
 * Puts the last visit in the cache: the shared reads, and the wallet's when it was saved for `owner`. A copy from
 * another version, for another wallet, or that cannot be read is removed from the device unread.
 */
export function restoreSavedVisit(
  client: QueryClient,
  store: SavedStore,
  { version, owner }: SavedVisitOptions,
) {
  restoredAt.set(client, Date.now());
  const shared = read(store, SAVED_SHARED, version);
  if (shared) restore(client, shared, isShared);
  const wallet = read(store, SAVED_WALLET, version);
  if (!wallet) return;
  if (!owner || wallet.owner !== owner) return forgetSavedWallet(store);
  const queries = (wallet.state as ReturnType<typeof dehydrate>).queries;
  const cards = cardsOf(owner, (key) => queries.find((q) => q.queryHash === hashKey(key))?.state.data);
  restore(client, wallet, walletPart(owner, cards));
}

/** Whether the answer the cache holds for `key` came from the saved copy and has not been read again since. */
export function shownFromSavedCopy(client: QueryClient, key: QueryKey): boolean {
  const at = restoredAt.get(client);
  const state = client.getQueryState(key);
  return at !== undefined && state?.data !== undefined && state.dataUpdatedAt < at;
}
