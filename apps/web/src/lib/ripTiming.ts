/**
 * Where the time goes between pressing Rip and the Card standing on its own screen. The run is several waits in a row (the
 * payment's confirmation, Collector Crypt opening the pack and pricing the Card, the Card's screen reading the chain, the
 * image, the texture, then the animation), and from outside they are one long "opening" screen, so each is marked as it ends.
 * The marks of the latest run are kept on `window.__ripTiming` (and as `performance` marks named `rip:<mark>`), where a
 * profiler attached to the browser reads them: `scripts/profile-rip.mjs` does.
 */
export const RIP_MARKS = [
  /** Rip pressed (after the guide, if it showed). */
  "tap",
  /** Collector Crypt returned the purchase to sign. */
  "pack-built",
  /** The wallet signed it. */
  "signed",
  /** Collector Crypt's server accepted and sent it. */
  "submitted",
  /** The payment confirmed on chain. */
  "confirmed",
  /** Collector Crypt opened the pack: the Card is known. */
  "opened",
  /** The Card's Buyback Price is known. */
  "priced",
  /** The Card's own screen has read the chain and drawn itself. */
  "screen-read",
  /** Its slab's image has loaded: the rip knows where to land. */
  "slab-shown",
  /** The Card's facts for the rip's three lines have arrived, or been given up on. */
  "facts",
  /** The Card's image is in the 3D scene as a texture. */
  "texture",
  /** The pack was torn (by the Player, or by itself). */
  "torn",
  /** The pack burst and the slab came out. */
  "burst",
  /** The slab is at rest on the Card's screen and the overlay is fading. */
  "done",
] as const;
export type RipMark = (typeof RIP_MARKS)[number];
export type RipMarks = Partial<Record<RipMark, number>>;

type Holder = { __ripTiming?: RipMarks; __ripScene?: Record<string, number> };

/**
 * How long each part of bringing the 3D scene up took, in milliseconds, kept on `window.__ripScene`: its code, the pack's
 * face, the texture, the WebGL context, building the scene, and the warm-up draw inside that. They run one after another on
 * the main thread while the flat pack stands in, and together they are the one long frame of the opening screen.
 */
export function ripSceneStep(step: string, ms: number): void {
  if (typeof window === "undefined") return;
  const holder = window as Holder;
  holder.__ripScene = { ...holder.__ripScene, [step]: Math.round(ms) };
}

/** Starts a run: earlier marks are dropped. */
export function ripTimingStart(now: number = performance.now()): void {
  if (typeof window === "undefined") return;
  (window as Holder).__ripTiming = { tap: now };
  mark("tap");
}

/** Marks a moment of the current run, once: the first time it happens is the one that counts. */
export function ripMark(name: RipMark, now: number = performance.now()): void {
  if (typeof window === "undefined") return;
  const marks = (window as Holder).__ripTiming;
  if (!marks || marks[name] !== undefined) return;
  marks[name] = now;
  mark(name);
}

function mark(name: RipMark): void {
  try {
    performance.mark(`rip:${name}`);
  } catch {
    // an environment without the User Timing API keeps the numbers on the window only
  }
}

export type RipStage = { stage: string; ms: number };

/**
 * The waits of a run, each from the end of the one before it, in the order they are waited for. The Card's data, its screen
 * and its texture overlap with the tear (the Player tears while the payment confirms), so the animation's own time is counted
 * from whichever came last: the tear, or the texture the burst waits for.
 */
export function ripStages(marks: RipMarks): RipStage[] {
  const out: RipStage[] = [];
  const span = (stage: string, from: RipMark, to: RipMark) => {
    const a = marks[from];
    const b = marks[to];
    if (a !== undefined && b !== undefined) out.push({ stage, ms: Math.round(b - a) });
  };
  span("purchase built", "tap", "pack-built");
  span("wallet signature", "pack-built", "signed");
  span("sent by Collector Crypt", "signed", "submitted");
  span("transaction confirmation", "submitted", "confirmed");
  span("pack opened (Card data)", "confirmed", "opened");
  span("Buyback Price", "opened", "priced");
  span("Card screen read", "priced", "screen-read");
  span("slab image", "screen-read", "slab-shown");
  span("texture ready", "slab-shown", "texture");
  const { torn, texture, done, tap } = marks;
  if (torn !== undefined && texture !== undefined && done !== undefined) {
    out.push({ stage: "animation to hand-over", ms: Math.round(done - Math.max(torn, texture)) });
  }
  if (tap !== undefined && done !== undefined) out.push({ stage: "total", ms: Math.round(done - tap) });
  return out;
}
