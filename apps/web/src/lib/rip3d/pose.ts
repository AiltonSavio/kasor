import { DURATION, type TimelineState } from "./timeline";

/** Everything the scene needs to place its objects at one moment, as plain numbers. No drawing here. */
export type Pose = {
  /** 0 resting, 1 lifted off its place and tilted toward the viewer. */
  lift: number;
  /** The mouth's opening, 0 sealed to 1 fully open. */
  mouth: number;
  /** How far the pack has sunk beneath the slab, 0 to 1. */
  sink: number;
  /** The slab's rise out of the pack, 0 to 1 (in the pack's own space). */
  slabRise: number;
  /** 0 inside the pack's own placing, 1 exactly at the Reveal's pose. */
  slabBlend: number;
  /** 0 back to the viewer, 1 face on. */
  slabTurn: number;
  /** A small forward tip during the turn, back to 0 at its end. */
  slabDip: number;
  /** Where the reflection band is across the slab, 0 to 1 (1 is clear of the slab). */
  sweep: number;
  /** How strong the reflection is. */
  sheen: number;
  /** The coloured glow behind the pack, relative to the carousel's own (1 = the same). */
  glow: number;
  /** The light spilling from the mouth, 0 to 0.9. */
  beam: number;
};

const clamp01 = (x: number) => Math.min(1, Math.max(0, x));
const smooth = (a: number, b: number, x: number) => {
  const k = clamp01((x - a) / (b - a));
  return k * k * (3 - 2 * k);
};
const easeOut = (t: number) => 1 - (1 - clamp01(t)) ** 3;
const easeInOut = (t: number) => {
  const k = clamp01(t);
  return k < 0.5 ? 4 * k * k * k : 1 - (-2 * k + 2) ** 3 / 2;
};

/** The pose at this state; `ms` is the clock while holding or resting, so the light can pulse. */
export function poseAt(s: TimelineState, ms: number): Pose {
  const pulse = 0.5 + 0.5 * Math.sin(ms / 260);
  const beyond = (phase: TimelineState["phase"]) => {
    const order = ["lift", "ready", "tear", "open", "hold", "rise", "turn", "done"];
    return order.indexOf(s.phase) > order.indexOf(phase);
  };
  const lift = s.phase === "lift" ? easeOut(s.t / DURATION.lift) : 1;
  const mouth = s.phase === "open" ? easeOut(s.t / DURATION.open) : beyond("open") ? 1 : 0;
  const rise = s.phase === "rise" ? clamp01(s.t / DURATION.rise) : beyond("rise") ? 1 : 0;
  const turn = s.phase === "turn" ? clamp01(s.t / DURATION.turn) : s.phase === "done" ? 1 : 0;
  const slabRise = easeInOut(rise);
  const slabBlend = smooth(0.2, 1, rise);
  const dipT = smooth(0.1, 0.95, turn);
  const slabTurn = easeInOut(smooth(0.05, 0.9, turn));
  const sweepT = clamp01((turn - 0.4) / 0.55);
  const sheenBand = sweepT > 0 && sweepT < 1 ? Math.sin(sweepT * Math.PI) ** 0.7 : 0;
  const lit = mouth * (s.phase === "hold" ? 0.75 + 0.25 * pulse : 1);
  const glowBase = 0.55 + 0.35 * lift + 0.35 * s.tear * (mouth < 1 ? 1 : 0) + 0.3 * lit;
  return {
    lift,
    mouth,
    sink: easeInOut(clamp01((rise - 0.12) / 0.88)),
    slabRise,
    slabBlend,
    slabTurn,
    slabDip: dipT >= 1 ? 0 : 0.12 * Math.sin(Math.PI * dipT),
    sweep: easeInOut(sweepT),
    sheen: 0.85 * sheenBand,
    glow: Math.min(1.4, glowBase * (1 - 0.2 * smooth(0.5, 1, turn))),
    beam: Math.min(0.9, 0.9 * lit * (1 - smooth(0.3, 1, rise))),
  };
}
