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

/** What came of a purchase that went through the guide: it went ahead with this result, or the Player cancelled it. */
export type Guided<T> = { proceeded: false } | { proceeded: true; value: T };

/**
 * Shows the guide when it has not been seen, then carries on with the purchase only if the Player took a step that says so:
 * the last step's button ("finished") or "Skip and continue" ("skipped"). Closing it with the X, Escape, a tap beside it or
 * the browser's Back ("cancelled") stops the purchase and spends nothing, and does not count as seen, so the guide is
 * offered again. A guide that cannot be shown at all (an exception) does not block the purchase: the Player did press Rip.
 */
export async function runWithGuide<T>(
  guide: ReturnType<typeof createGuide>,
  show: () => Promise<unknown>,
  purchase: () => Promise<T>,
): Promise<Guided<T>> {
  if (guide.shouldShow()) {
    let how: unknown;
    try {
      how = await show();
    } catch {
      how = "skipped";
    }
    if (how !== "finished" && how !== "skipped") return { proceeded: false };
    guide.markSeen();
  }
  return { proceeded: true, value: await purchase() };
}

/** How the guide ended: the last step, "Skip and continue", or closed without choosing (X, Escape, a tap beside it, Back). */
export type GuideEnd = "finished" | "skipped" | "cancelled";

/** The guide's position: Back and Next move one step, Skip ends it, and Next on the last step finishes it. */
export function guideStepper(total: number) {
  const state = {
    index: 0,
    done: undefined as GuideEnd | undefined,
    get counter() {
      return `Step ${state.index + 1} of ${total}`;
    },
    /** The progress segments at the top: the ones before the step are done, its own is filling now. */
    get segments(): ("done" | "now" | "todo")[] {
      return Array.from({ length: total }, (_, i) =>
        i < state.index ? "done" : i === state.index ? "now" : "todo",
      );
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

/** How far a finger must travel sideways for a swipe, and how much more sideways than up or down. */
const SWIPE_MIN_PX = 48;
const SWIPE_RATIO = 1.5;

/** A finger's move across the guide as a step: to the left is Next, to the right is Back; anything else is not a swipe. */
export function guideSwipe(dx: number, dy: number): "next" | "back" | undefined {
  if (Math.abs(dx) < SWIPE_MIN_PX || Math.abs(dx) < Math.abs(dy) * SWIPE_RATIO) return undefined;
  return dx < 0 ? "next" : "back";
}

/** Past this, a finger's move is no longer a tap's jitter. */
const MOVE_SLOP_PX = 8;

/**
 * Whether a finger's move so far is the guide's sideways swipe rather than the browser's: the guide then cancels the browser's
 * own handling, so a swipe neither pans nor starts a fling (a tap that stops a fling is dropped: Got it right after a swipe did
 * nothing). Up and down stay the browser's, so a step taller than the screen scrolls.
 */
export function sidewaysMove(dx: number, dy: number): boolean {
  return Math.abs(dx) > MOVE_SLOP_PX && Math.abs(dx) > Math.abs(dy);
}
