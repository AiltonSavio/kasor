type Store = Pick<Storage, "getItem" | "setItem">;

export type StoryId = "token" | "borrow" | "predictions" | "split" | "rip" | "rip-again";

export const guideSeenKey = (story: StoryId) =>
  story === "borrow" ? "kasor:guide-seen" : `kasor:guide-seen:${story}`;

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
      } catch {}
    },
  };
}

export function browserStorage(): Store | undefined {
  try {
    return localStorage;
  } catch {
    return undefined;
  }
}

export type Guided<T> = { proceeded: false } | { proceeded: true; value: T };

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

export type GuideEnd = "finished" | "skipped" | "cancelled";

export function guideStepper(total: number) {
  const state = {
    index: 0,
    done: undefined as GuideEnd | undefined,
    get counter() {
      return `Step ${state.index + 1} of ${total}`;
    },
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

const SWIPE_MIN_PX = 48;
const SWIPE_RATIO = 1.5;

export function guideSwipe(dx: number, dy: number): "next" | "back" | undefined {
  if (Math.abs(dx) < SWIPE_MIN_PX || Math.abs(dx) < Math.abs(dy) * SWIPE_RATIO) return undefined;
  return dx < 0 ? "next" : "back";
}

const MOVE_SLOP_PX = 8;

const TAP_MAX_MS = 500;
const SCROLL_SETTLE_MS = 150;

export function isTap(touch: { dx: number; dy: number; heldMs: number; sinceScrollMs: number }): boolean {
  return (
    Math.abs(touch.dx) <= MOVE_SLOP_PX &&
    Math.abs(touch.dy) <= MOVE_SLOP_PX &&
    touch.heldMs <= TAP_MAX_MS &&
    touch.sinceScrollMs >= SCROLL_SETTLE_MS
  );
}

export function guideTap(x: number, width: number): "next" | "back" {
  return x < width / 3 ? "back" : "next";
}

export function sidewaysMove(dx: number, dy: number): boolean {
  return Math.abs(dx) > MOVE_SLOP_PX && Math.abs(dx) > Math.abs(dy);
}
