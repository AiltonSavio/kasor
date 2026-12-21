type Store = Pick<Storage, "getItem" | "setItem">;

const key = (wallet: string) => `kasor:yours-shape:${wallet}`;
export const DEFAULT_SHAPE: readonly number[] = [1];
/** One more than the longest shelf drawn whole, so a longer one is remembered as folded (`shelfFold`). */
const MAX_ROWS = 10;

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

const LAST = "kasor:yours-last";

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
  } catch {}
}

export type YoursSizes = { tiles: number; cards: readonly number[] };

const sizesKey = (wallet: string) => `kasor:yours-sizes:${wallet}`;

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
  } catch {}
}
