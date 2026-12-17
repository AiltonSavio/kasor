export const BACK_SOON = "Back in a moment. We’ll retry automatically.";

let waitingCount = 0;
const listeners = new Set<() => void>();
export const originWait = {
  subscribe(listener: () => void) {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },
  active: () => waitingCount > 0,
};

function change(delta: number) {
  waitingCount += delta;
  for (const listener of listeners) listener();
}

// ORIGIN_HELD comes from the front door before the application saw the request.
// A missing reply is different. Only reads and idempotent reservations can replay it here.
export async function duringSwitch<T extends { status: number; code?: unknown }>(
  request: () => Promise<T>,
  retryUnknown: boolean,
  waiting?: () => void,
): Promise<T> {
  const until = Date.now() + 9 * 60_000;
  let notified = false;
  try {
    for (;;) {
      const answer = await request();
      const held = answer.status === 503 && answer.code === "ORIGIN_HELD";
      const unavailable = answer.status === 503 && answer.code === "ORIGIN_UNREACHABLE";
      if ((!held && !(retryUnknown && unavailable)) || Date.now() >= until) return answer;
      if (!notified) {
        notified = true;
        change(1);
        waiting?.();
      }
      await new Promise((resolve) => setTimeout(resolve, 3000 + Math.random() * 750));
    }
  } finally {
    if (notified) change(-1);
  }
}
