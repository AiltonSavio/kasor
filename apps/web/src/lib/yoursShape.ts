// The shape of Your Cards the last time it loaded in this browser: how many rows each section had, in order (the Sold
// section last). The skeleton draws the same sections and rows, so on a return visit nothing moves when the list arrives.

type Store = Pick<Storage, "getItem" | "setItem">;

const key = (wallet: string) => `card-margin:yours-shape:${wallet}`;
/** A first visit, or nothing remembered: one section of two rows. */
export const DEFAULT_SHAPE: readonly number[] = [2];
/** More rows than this are below the fold anyway. */
const MAX_ROWS = 6;

export function readShape(store: Store, wallet: string | undefined): readonly number[] {
  if (!wallet) return DEFAULT_SHAPE;
  try {
    const parsed: unknown = JSON.parse(store.getItem(key(wallet)) ?? "null");
    if (!Array.isArray(parsed)) return DEFAULT_SHAPE;
    const counts = parsed
      .filter((n): n is number => Number.isInteger(n) && n > 0)
      .map((n) => Math.min(n, MAX_ROWS));
    return counts.length > 0 ? counts.slice(0, 4) : DEFAULT_SHAPE;
  } catch {
    return DEFAULT_SHAPE;
  }
}

const LAST = "card-margin:yours-last";

/** The wallet whose list showed last in this browser: the skeleton's stand-in while a remembered wallet reconnects. */
export function lastListWallet(store: Store): string | undefined {
  try {
    return store.getItem(LAST) ?? undefined;
  } catch {
    return undefined;
  }
}

export function saveShape(store: Store, wallet: string, counts: readonly number[]): void {
  try {
    store.setItem(key(wallet), JSON.stringify(counts.filter((n) => n > 0)));
    store.setItem(LAST, wallet);
  } catch {
    // Storage blocked: the next skeleton is the default one.
  }
}

/**
 * A wallet that has just received its first Card from a rip has no remembered shape, and its list is one Card: the skeleton
 * the next visit draws is one row, not the default two. A wallet with a shape keeps it (the list's own save updates it).
 */
export function seedShapeAfterRip(store: Store, wallet: string): void {
  try {
    if (store.getItem(key(wallet)) === null) saveShape(store, wallet, [1]);
  } catch {
    // Storage blocked: the next skeleton is the default one.
  }
}

/**
 * The measured heights of the list the last time it showed at this window width: the tiles' row and each section's box, in
 * order. With them the skeleton draws the very boxes the list fills, so nothing below moves when it arrives (QA 2026-11-27,
 * defect 6: rows of different kinds are 152 to 186 px tall, a skeleton row 166). Kept only for the width they were measured at.
 */
export type YoursSizes = { tiles: number; cards: readonly number[] };

const sizesKey = (wallet: string) => `card-margin:yours-sizes:${wallet}`;

export function readSizes(
  store: Store,
  wallet: string | undefined,
  width: number,
  sections: number,
): YoursSizes | undefined {
  if (!wallet) return undefined;
  try {
    const saved = JSON.parse(store.getItem(sizesKey(wallet)) ?? "null") as {
      width?: unknown;
      tiles?: unknown;
      cards?: unknown;
    } | null;
    if (!saved || saved.width !== width || typeof saved.tiles !== "number") return undefined;
    const cards = Array.isArray(saved.cards)
      ? saved.cards.filter((n): n is number => typeof n === "number" && n > 0)
      : [];
    // the skeleton draws at most the first sections (`readShape`); their heights are the first ones measured
    return cards.length >= sections && saved.tiles > 0
      ? { tiles: saved.tiles, cards: cards.slice(0, sections) }
      : undefined;
  } catch {
    return undefined;
  }
}

export function saveSizes(store: Store, wallet: string, width: number, sizes: YoursSizes): void {
  try {
    store.setItem(sizesKey(wallet), JSON.stringify({ width, tiles: sizes.tiles, cards: sizes.cards }));
  } catch {
    // Storage blocked: the next skeleton uses its own row heights.
  }
}
