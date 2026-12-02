type Store = Pick<Storage, "getItem" | "setItem">;

/** The stories of "How it works", one per feature. */
export type StoryId = "borrow" | "predictions" | "split";

/** Borrow keeps the key from before there were stories, so a device that saw the guide is not offered it again. */
export const guideSeenKey = (story: StoryId) =>
  story === "borrow" ? "card-margin:guide-seen" : `card-margin:guide-seen:${story}`;

/**
 * Whether a story's first-time offer has been seen on this device, each story on its own. A skip counts as seen. Where
 * storage is unavailable the answer is kept in memory for the session, so a Player is not asked again and again and a
 * purchase never waits on storage.
 */
export function createGuide(store: Store | undefined, story: StoryId = "borrow") {
  const KEY = guideSeenKey(story);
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
    /** A swipe or a tap: one step either way, never past either end, so it never finishes the guide. Whether it moved. */
    go(move: "next" | "back"): boolean {
      if (move === "next" ? state.index >= total - 1 : state.index === 0) return false;
      state.index += move === "next" ? 1 : -1;
      return true;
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

/** Longer than this, a finger held still is a press, not a tap. */
const TAP_MAX_MS = 500;
/** A finger down this soon after the step scrolled is stopping the scroll, not tapping. */
const SCROLL_SETTLE_MS = 150;

/**
 * A finger that went down and up without travelling, briefly, while the step was not scrolling: a tap, not a swipe, a scroll,
 * a press or a finger stopping a scroll (a tall step scrolls on a phone on its side or with large text).
 */
export function isTap(touch: { dx: number; dy: number; heldMs: number; sinceScrollMs: number }): boolean {
  return (
    Math.abs(touch.dx) <= MOVE_SLOP_PX &&
    Math.abs(touch.dy) <= MOVE_SLOP_PX &&
    touch.heldMs <= TAP_MAX_MS &&
    touch.sinceScrollMs >= SCROLL_SETTLE_MS
  );
}

/** A tap on the guide as a step, as in stories apps: the left third of the screen is Back, the rest is Next. */
export function guideTap(x: number, width: number): "next" | "back" {
  return x < width / 3 ? "back" : "next";
}

/**
 * Whether a finger's move so far is the guide's sideways swipe rather than the browser's: the guide then cancels the browser's
 * own handling, so a swipe neither pans nor starts a fling (a tap that stops a fling is dropped: Got it right after a swipe did
 * nothing). Up and down stay the browser's, so a step taller than the screen scrolls.
 */
export function sidewaysMove(dx: number, dy: number): boolean {
  return Math.abs(dx) > MOVE_SLOP_PX && Math.abs(dx) > Math.abs(dy);
}
