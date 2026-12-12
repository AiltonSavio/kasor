import { BURST_MS, DETAIL_MS, FIRST_DETAIL_MS, type PhaseClock } from "@/lib/rip3d/timeline";
export const editions = ["mint", "tide", "eclipse"] as const;
export type Edition = (typeof editions)[number];
const choreography = {
  mint: {
    exitMs: 1100,
    emergeMs: [480, 1060],
    depth: 0.16,
    lift: 0.29,
    forward: 0.4,
    yaw: -0.28,
    grow: 0.1,
    swing: 0.37,
    bank: 0.04,
    drop: 0.09,
    push: 0.32,
  },
  tide: {
    exitMs: 1360,
    emergeMs: [530, 1260],
    depth: 0.26,
    lift: 0.43,
    forward: 0.12,
    yaw: 0.58,
    grow: 0.05,
    swing: -0.65,
    bank: -0.29,
    drop: -0.83,
    push: 0.18,
  },
  eclipse: {
    exitMs: 940,
    emergeMs: [450, 990],
    depth: 1.65,
    lift: 0.12,
    forward: 0.75,
    yaw: -1.45,
    grow: 0.16,
    swing: 1.05,
    bank: 0.16,
    drop: 0.5,
    push: -1.18,
  },
} as const;
export function ramp(a: number, b: number, x: number) {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
}
export function shot(mode: Edition, ms: number, clock: PhaseClock) {
  const mint = mode === "mint",
    tide = mode === "tide";
  const pose = choreography[mode];
  const release = ms - BURST_MS;
  const exit = ramp(0, pose.exitMs, release);
  const arrive = ramp(0, FIRST_DETAIL_MS - BURST_MS, release);
  const finish = clock.phase === "done" ? 1 : clock.phase === "flip" ? ramp(0, 0.88, clock.t) : 0;
  const stage = 1 - finish;
  const detail = Math.max(0, (ms - FIRST_DETAIL_MS) / DETAIL_MS);
  const beat = Math.sin(Math.PI * detail);
  const lift = Math.sin(Math.PI * arrive);
  const yaw = mint ? 0.23 * beat : tide ? 0.39 * Math.sin(detail * 2.9) : 0.64 * beat;
  return {
    exit,
    pose,
    emerging: ramp(pose.emergeMs[0], pose.emergeMs[1], release),
    ticker: clock.phase === "done" ? 1 : clock.phase === "flip" ? ramp(0.16, 0.64, clock.t) : 0,
    arrive,
    finish,
    stage,
    detail,
    retreat: ramp(60, BURST_MS, ms),
    x: tide ? 0.27 * lift - 0.09 * beat : mint ? 0 : -0.14 * lift,
    y: -0.36 * arrive + pose.lift * lift + 0.045 * beat,
    z: pose.forward * lift + 0.08 * Math.sin(detail * Math.PI * 2),
    roll: tide ? -0.37 * lift + 0.09 * beat : mint ? 0.02 * beat : 0.14 * lift,
    yaw: yaw + pose.yaw * (1 - arrive),
    pitch: mint ? -0.19 * lift : tide ? 0.32 * lift : 0.16 * beat,
    width: 0.7 + 0.24 * arrive + pose.grow * lift + 0.045 * beat,
  };
}
