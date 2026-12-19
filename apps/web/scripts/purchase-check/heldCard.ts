import { Stopped } from "./report";

/** A Card and the wallet that holds it, sold by the sale paths without being offered to its holder. */
export type Held = { card: string; wallet: string };

/** How many Cards one sale path may see move under it before it gives up: the market then moves faster than the check. */
const TRIES = 2;

/**
 * The Card the sale paths share. It belongs to someone else and can be sold or moved at any moment, so a Card that
 * has moved is set aside and the next one found, past every Card set aside so far.
 */
export function heldCards(find: (moved: ReadonlySet<string>) => Promise<Held>) {
  const moved = new Set<string>();
  let found: Promise<Held> | undefined;
  return {
    current: () => {
      found ??= find(moved);
      return found;
    },
    moved(held: Held) {
      moved.add(held.card);
      found = undefined;
    },
  };
}

/**
 * Runs one sale path with a Card its holder has now. A Card gone before the path starts, or gone by the time its
 * sale was refused, has moved: the path runs again with another. A refusal while the holder still has the Card is the
 * path's own failure. Only Cards that keep moving, or none to be found, leave the path not run.
 */
export async function sellingHeld<T>(
  cards: ReturnType<typeof heldCards>,
  holds: (held: Held) => Promise<boolean>,
  sell: (held: Held) => Promise<T>,
  onMoved: (held: Held) => void = () => {},
): Promise<T> {
  const set = (held: Held) => {
    cards.moved(held);
    onMoved(held);
  };
  for (let tried = 0; tried < TRIES; tried++) {
    const held = await cards.current();
    if (!(await holds(held))) {
      set(held);
      continue;
    }
    try {
      return await sell(held);
    } catch (error) {
      if (await holds(held)) throw error;
      set(held);
    }
  }
  throw new Stopped(
    "a Card to sell",
    `${TRIES} Cards moved away from their holders while the check ran, so no sale was built.`,
    "skip",
  );
}
