/** The rip's phases and what moves them on. The scene reads the state; nothing here knows about drawing. */
export type Phase = "lift" | "ready" | "tear" | "open" | "hold" | "rise" | "turn" | "done";

/** How long each timed phase runs, in ms. `ready`, `tear` and `hold` last as long as the Player or the Card takes. */
export const DURATION = { lift: 650, open: 520, rise: 1050, turn: 950 } as const;

export type TimelineState = {
  phase: Phase;
  /** Milliseconds into the phase. */
  t: number;
  /** How much of the seal is torn, 0 to 1. */
  tear: number;
  /** The Player pressed Skip: every remaining phase is passed as soon as the Card is there. */
  skipped: boolean;
};

export type Input = {
  /** The real Card has arrived and its face is ready to draw. */
  cardReady: boolean;
  /** Where the tear is now, when the Player's finger or the automatic tear is moving it. */
  tear?: number;
  skip?: boolean;
};

export const initial = (): TimelineState => ({ phase: "lift", t: 0, tear: 0, skipped: false });

const to = (s: TimelineState, phase: Phase): TimelineState => ({ ...s, phase, t: 0 });

/** Advance by `dt` ms. Never goes back from `done`, and never leaves `hold` before the Card is ready. */
export function step(state: TimelineState, dt: number, input: Input): TimelineState {
  let s = state;
  if (s.phase === "done") return s;
  if (input.skip && !s.skipped) s = { ...s, skipped: true };
  if (s.skipped) {
    if (input.cardReady) return { ...s, phase: "done", t: 0, tear: 1 };
    return s.phase === "hold" ? s : { ...s, phase: "hold", t: 0, tear: 1 };
  }
  const t = s.t + dt;
  switch (s.phase) {
    case "lift":
      return t >= DURATION.lift ? to(s, "ready") : { ...s, t };
    case "ready":
    case "tear": {
      const tear = input.tear ?? s.tear;
      if (tear >= 1) return { ...to(s, "open"), tear: 1 };
      return { ...s, t, tear, phase: tear > 0 ? "tear" : "ready" };
    }
    case "open":
      if (t < DURATION.open) return { ...s, t };
      return input.cardReady ? to(s, "rise") : to(s, "hold");
    case "hold":
      return input.cardReady ? to(s, "rise") : { ...s, t };
    case "rise":
      return t >= DURATION.rise ? to(s, "turn") : { ...s, t };
    case "turn":
      return t >= DURATION.turn ? to(s, "done") : { ...s, t };
    case "done":
      return s;
  }
}
