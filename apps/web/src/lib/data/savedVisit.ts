import {
  dehydrate,
  hashKey,
  hydrate,
  type Query,
  type QueryClient,
  type QueryKey,
} from "@tanstack/react-query";
import type { OwnedCard } from "../cards";
import type { CardOrigin } from "../checkout/session";
import type { OpenLoan } from "../loans";
import { walletKey } from "./client";

/**
 * The last visit, saved on the device and shown on the next one while each read refreshes (the spec's table "How stale
 * may a screen be"). Two slots: the reads every visitor shares (the pack and market lists), and one wallet's Cards, Loans
 * and USDC balance, with the owner it belongs to. Only the reads named here are saved. A Loan's own record, which its
 * screen reads for debt and Deadline, a Card's own Buyback Price, which its screen sells at, a quote and anything an
 * action signs are never saved. What is restored is drawn at once and counts as out of date: any read of it, a screen's
 * or an action's, goes to the network.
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
const WALLET_PARTS = new Set(["loans", "owned", "sales", "usdc", "card-origins"]);

const isShared = (key: QueryKey) => key.length === 1 && SHARED_SUBJECTS.has(key[0] as string);

/**
 * The wallet's own reads, the records and pictures of the Cards its Loans and wallet hold, with their prices, and the
 * names of the tokens its Cards were bought for.
 */
function walletPart(owner: string, { cards, tokens }: Held) {
  return (key: QueryKey): boolean => {
    const [subject, first, part, viewer] = key;
    if (subject === "wallet") return first === owner && key.length === 3 && WALLET_PARTS.has(part as string);
    if (subject === "token") return part === "ticker" && key.length === 3 && tokens.has(first as string);
    if (subject === "buybacks") return key.length > 1 && key.slice(1).every((c) => cards.has(c as string));
    if (subject !== "card" || !cards.has(first as string)) return false;
    if (part === "info") return viewer === owner && key.length === 4;
    return part === "picture" && key.length === 3;
  };
}

type Held = { cards: ReadonlySet<string>; tokens: ReadonlySet<string> };

/** The Cards of the owner's Loans and wallet, and the tokens its Cards were bought for, from the reads that list them. */
function heldBy(owner: string, listed: (key: QueryKey) => unknown): Held {
  const loans = listed([...walletKey(owner), "loans"]);
  const owned = listed([...walletKey(owner), "owned"]);
  const origins = listed([...walletKey(owner), "card-origins"]);
  return {
    cards: new Set([
      ...(Array.isArray(loans) ? (loans as OpenLoan[]).map((l) => l.card as string) : []),
      ...(Array.isArray(owned) ? (owned as OwnedCard[]).map((c) => c.address as string) : []),
    ]),
    tokens: new Set(
      Array.isArray(origins) ? (origins as CardOrigin[]).flatMap((o) => (o.token ? [o.token] : [])) : [],
    ),
  };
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

type Saved = ReturnType<typeof dehydrate>["queries"];

const answered = (client: QueryClient): Saved =>
  dehydrate(client, { shouldDehydrateQuery: (query: Query) => query.state.status === "success" }).queries;

/** This tab's answers and the device's, the newer of each read: another tab may have read something since. */
function newest(mine: Saved, slot: Slot | undefined): Saved {
  const byRead = new Map(mine.map((q) => [q.queryHash, q]));
  for (const q of (slot?.state as { queries?: Saved } | undefined)?.queries ?? []) {
    const held = byRead.get(q.queryHash);
    if (!held || held.state.dataUpdatedAt < q.state.dataUpdatedAt) byRead.set(q.queryHash, q);
  }
  return [...byRead.values()];
}

const found = (queries: Saved) => (key: QueryKey) =>
  queries.find((q) => q.queryHash === hashKey(key))?.state.data;

/**
 * Saves the shared reads and the owner's, each the newest this tab or the device holds; with no owner, no wallet's copy
 * is kept.
 */
export function saveVisit(client: QueryClient, store: SavedStore, { version, owner }: SavedVisitOptions) {
  const mine = answered(client);
  const shared = newest(mine, peek(store, SAVED_SHARED, version)).filter((q) => isShared(q.queryKey));
  write(store, SAVED_SHARED, { version, state: { mutations: [], queries: shared } });
  if (!owner) return write(store, SAVED_WALLET, undefined);
  const device = peek(store, SAVED_WALLET, version);
  const all = newest(mine, device?.owner === owner ? device : undefined);
  const keep = walletPart(owner, heldBy(owner, found(all)));
  write(store, SAVED_WALLET, {
    version,
    owner,
    state: { mutations: [], queries: all.filter((q) => keep(q.queryKey)) },
  });
}

/** When each client took its saved copy: an answer older than that came from it. */
const restoredAt = new WeakMap<QueryClient, number>();

/** The slot this version saved, if it can be read. */
function peek(store: SavedStore, name: string, version: string): Slot | undefined {
  try {
    const text = store.getItem(name);
    const slot = text === null ? undefined : (decode(text) as Slot);
    if (slot?.version === version && slot.state) return slot;
  } catch {}
  return undefined;
}

/** The slot this version saved; one from another version, or that cannot be read, is removed. */
function read(store: SavedStore, name: string, version: string): Slot | undefined {
  const slot = peek(store, name, version);
  if (!slot) write(store, name, undefined);
  return slot;
}

/**
 * A slot's reads that `keep` allows, into the cache, marked out of date: drawn, and read again by whoever asks. A read
 * the cache holds a newer answer for keeps it.
 */
function restore(client: QueryClient, slot: Slot, keep: (key: QueryKey) => boolean) {
  const queries = (slot.state as ReturnType<typeof dehydrate>).queries.filter((q) => keep(q.queryKey));
  hydrate(client, { mutations: [], queries });
  const restored = new Set(queries.map((q) => q.queryHash));
  void client.invalidateQueries({
    predicate: (q) => restored.has(q.queryHash) && shownFromSavedCopy(client, q.queryKey),
    refetchType: "none",
  });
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
  if (!owner || wallet.owner !== owner) return write(store, SAVED_WALLET, undefined);
  restore(
    client,
    wallet,
    walletPart(owner, heldBy(owner, found((wallet.state as ReturnType<typeof dehydrate>).queries))),
  );
}

/** Whether the answer the cache holds for `key` came from the saved copy and has not been read again since. */
export function shownFromSavedCopy(client: QueryClient, key: QueryKey): boolean {
  const state = client.getQueryState(key);
  return state !== undefined && fromSave(client, state);
}

/**
 * The same, in a screen: give it the read's `useQuery` result. Reading the result's time makes the screen draw again
 * when this visit's read lands, even with the answer the last visit saved, which leaves the read's data unchanged.
 */
export function readShowsSavedCopy(
  client: QueryClient,
  read: { data: unknown; dataUpdatedAt: number },
): boolean {
  return fromSave(client, read);
}

function fromSave(client: QueryClient, { data, dataUpdatedAt }: { data: unknown; dataUpdatedAt: number }) {
  const at = restoredAt.get(client);
  return at !== undefined && data !== undefined && dataUpdatedAt < at;
}
