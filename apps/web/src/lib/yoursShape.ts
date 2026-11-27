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

export function saveShape(store: Store, wallet: string, counts: readonly number[]): void {
  try {
    store.setItem(key(wallet), JSON.stringify(counts.filter((n) => n > 0)));
  } catch {
    // Storage blocked: the next skeleton is the default one.
  }
}
