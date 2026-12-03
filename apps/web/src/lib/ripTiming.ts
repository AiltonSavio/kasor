export const RIP_MARKS = [
  "tap",
  "pack-built",
  "signed",
  "submitted",
  "confirmed",
  "opened",
  "priced",
  "screen-read",
  "slab-shown",
  "facts",
  "texture",
  "torn",
  "burst",
  "done",
] as const;
export type RipMark = (typeof RIP_MARKS)[number];
export type RipMarks = Partial<Record<RipMark, number>>;

type Holder = { __ripTiming?: RipMarks; __ripScene?: Record<string, number> };

export function ripSceneStep(step: string, ms: number): void {
  if (typeof window === "undefined") return;
  const holder = window as Holder;
  holder.__ripScene = { ...holder.__ripScene, [step]: Math.round(ms) };
}

export function ripTimingStart(now: number = performance.now()): void {
  if (typeof window === "undefined") return;
  (window as Holder).__ripTiming = { tap: now };
  mark("tap");
}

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
