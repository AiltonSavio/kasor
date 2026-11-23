type Store = Pick<Storage, "getItem" | "setItem">;

const KEY = "card-margin:guide-seen";

/**
 * Whether the first-time guide has been seen on this device. A skip counts as seen. Where storage is unavailable
 * the answer is kept in memory for the session, so a Player is not asked again and again and a purchase never waits
 * on storage.
 */
export function createGuide(store: Store | undefined) {
  let inMemory = false;
  return {
    shouldShow(): boolean {
      if (inMemory) return false;
      try {
        return store?.getItem(KEY) !== "1";
      } catch {
        return true;
      }
    },
    markSeen(): void {
      inMemory = true;
      try {
        store?.setItem(KEY, "1");
      } catch {
        // storage blocked: remembered for this session only
      }
    },
  };
}

/** The browser's storage, or none where it cannot be reached. */
export function browserStorage(): Store | undefined {
  try {
    return localStorage;
  } catch {
    return undefined;
  }
}

/**
 * Shows the guide when it has not been seen (and counts it as seen however it ended: finished, skipped or failed), then
 * always carries on with the purchase and returns its result. The guide can never stop a purchase.
 */
export async function runWithGuide<T>(
  guide: ReturnType<typeof createGuide>,
  show: () => Promise<unknown>,
  purchase: () => Promise<T>,
): Promise<T> {
  if (guide.shouldShow()) {
    try {
      await show();
    } catch {
      // the guide could not be shown: the purchase still goes ahead
    }
    guide.markSeen();
  }
  return purchase();
}

export type GuideEnd = "finished" | "skipped";

/** The guide's position: Back and Next move one step, Skip ends it, and Next on the last step finishes it. */
export function guideStepper(total: number) {
  const state = {
    index: 0,
    done: undefined as GuideEnd | undefined,
    get counter() {
      return `Step ${state.index + 1} of ${total}`;
    },
    next(): "continue" | "finished" {
      if (state.index >= total - 1) {
        state.done = "finished";
        return "finished";
      }
      state.index++;
      return "continue";
    },
    back(): void {
      if (state.index > 0) state.index--;
    },
    skip(): void {
      state.done = "skipped";
    },
  };
  return state;
}
