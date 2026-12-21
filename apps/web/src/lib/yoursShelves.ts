import { LAST_SECS } from "./countdown";
import type { Run } from "./yoursRuns";
import type { OwnedRow, YoursRow } from "./yoursSections";

/**
 * The kept Cards bought for one token: `null` for Cards bought with USDC alone, `undefined` while it is not known which
 * token each Card came from.
 */
export type Shelf = { token: string | null | undefined; value: bigint; cards: OwnedRow[] };

/** What a shelf shows of its token, once read: its mark, its name, its ticker and its price in dollars. */
export type ShelfToken = { name: string; symbol: string; image?: string; priceUsd?: number };
export type ShelfTokens = Readonly<Record<string, ShelfToken | undefined>>;

const endOf = (r: OwnedRow) => (r.windowEndsAt ? Math.floor(r.windowEndsAt.getTime() / 1000) : undefined);

/** A Card in its last day to sell first, then the newest pull (every window is as long, so the latest end is newest). */
function cardOrder(now: number) {
  const lastDay = (r: OwnedRow) => {
    const end = endOf(r);
    return end !== undefined && end > now && end - now < LAST_SECS;
  };
  return (a: OwnedRow, b: OwnedRow) => {
    if (lastDay(a) !== lastDay(b)) return lastDay(a) ? -1 : 1;
    const x = endOf(a);
    const y = endOf(b);
    if (x === undefined || y === undefined) return x === y ? 0 : x === undefined ? 1 : -1;
    return y - x;
  };
}

const newest = (s: Shelf) => Math.max(...s.cards.map((c) => endOf(c) ?? Number.NEGATIVE_INFINITY));

/**
 * Kept Cards with no Loan, on a shelf per token, the shelf with the newest pull first and USDC last. With no `origins`
 * (not read yet, or refused) they share one shelf that names no token.
 */
export function shelvesOf(
  rows: readonly YoursRow[],
  origins: ReadonlyMap<string, string> | undefined,
  now: bigint,
): Shelf[] {
  const by = new Map<string | null | undefined, Shelf>();
  for (const r of rows) {
    if (r.kind !== "owned" || r.owed !== undefined) continue;
    const token = origins ? (origins.get(r.card) ?? null) : undefined;
    const shelf = by.get(token) ?? { token, value: 0n, cards: [] };
    shelf.value += r.value;
    shelf.cards.push(r);
    by.set(token, shelf);
  }
  const order = cardOrder(Number(now));
  return [...by.values()]
    .map((s) => ({ ...s, cards: s.cards.sort(order) }))
    .sort((a, b) => (a.token === null ? 1 : b.token === null ? -1 : newest(b) - newest(a)));
}

/**
 * Where Your Cards draws each Card: kept Cards on their token's shelf; a Card with a Loan or a trade,
 * and every Card of a Run in the list sections above.
 */
export function collectionLayout(
  rows: readonly YoursRow[],
  origins: ReadonlyMap<string, string> | undefined,
  runs: readonly Run[],
  now: bigint,
): { shelves: Shelf[]; lent: YoursRow[] } {
  const inRun = new Set(runs.filter((r) => r.cards.length > 1).flatMap((r) => r.cards));
  const shelves = shelvesOf(
    rows.filter((r) => !inRun.has(r.card)),
    origins,
    now,
  );
  const onShelf = new Set(shelves.flatMap((s) => s.cards.map((c) => c.card)));
  return { shelves, lent: rows.filter((r) => !onShelf.has(r.card)) };
}

/** A token not read yet is named by its mint's ends; Cards bought with USDC alone sit on the USDC shelf. */
export function shelfName(token: Shelf["token"], tokens: ShelfTokens): string {
  if (token === undefined) return "Kept";
  if (token === null) return "USDC";
  return tokens[token]?.name ?? `${token.slice(0, 4)}…${token.slice(-4)}`;
}

/** A shelf's key and its heading's id part: its token's mint, `usdc` or `kept`. */
export const shelfKey = (token: Shelf["token"]) => (token === undefined ? "kept" : (token ?? "usdc"));

/** The id of a shelf's heading: what the totals' chip for its token links to. */
export const shelfId = (token: Shelf["token"]) => `shelf-${shelfKey(token)}`;

/** `yoursCollection.css` hides the fifth Card on of a folded shelf on a phone. */
const FOLDED_DESKTOP = 6;
const LONGEST = { phone: 6, desktop: 9 };

/**
 * How a long shelf is folded until it is asked for whole: `count` Cards, of which a phone shows its first four. `on` is
 * where it folds: a shelf of seven to nine is long on a phone and whole on a desktop. Nothing for a shelf short on both.
 */
export function shelfFold(cards: number): { on: "phone" | "all"; count: number } | undefined {
  if (cards > LONGEST.desktop) return { on: "all", count: FOLDED_DESKTOP };
  if (cards > LONGEST.phone) return { on: "phone", count: cards };
  return undefined;
}
