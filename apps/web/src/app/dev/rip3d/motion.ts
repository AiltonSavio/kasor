import { MOVE_PX } from "@/lib/rip3d/swipe";

export const release = (distance: number, pull: number) => distance < MOVE_PX || pull >= 0.44;

export const timings = {
  peel: { tear: 400, clear: 1240, end: 1770 },
  snap: { tear: 310, clear: 740, end: 1170 },
  glide: { tear: 250, clear: 1050, end: 1610 },
};
export type Study = keyof typeof timings;

export function advance(kind: Study, previous: number, delta: number, ready: boolean, skip: boolean) {
  const { tear, clear, end } = timings[kind];
  const ms = Math.min(skip ? end : previous + delta, ready ? end : tear);
  const phase = ms < tear ? "tear" : !ready ? "wait" : ms < clear ? "release" : ms < end ? "landing" : "done";
  return { ms, phase };
}

export const clamp = (t: number) => Math.min(1, Math.max(0, t));
function ease(x: number) {
  const t = clamp(x);
  return t * t * (3 - 2 * t);
}
export function pose(kind: Study, ms: number, pull: number) {
  const times = timings[kind];
  const tension = pull + (1 - pull) * ease(ms / times.tear);
  const flight = clamp((ms - times.tear) / (times.clear - times.tear));
  const land = ease((ms - times.clear) / (times.end - times.clear));
  const clear = kind === "snap" ? flight * flight : ease(flight);
  const tilt = (1 - land) * Math.sin(flight * 2.2);
  return { tension, flight, land, clear, tilt };
}

export function playbackStep(now: number, last: number, openedAt: number) {
  return Math.min(250, Math.max(0, now - Math.max(last, openedAt)));
}
