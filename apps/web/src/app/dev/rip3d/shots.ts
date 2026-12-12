import { BURST_MS, DETAIL_MS, FIRST_DETAIL_MS, type PhaseClock } from "@/lib/rip3d/timeline";
export const editions = ["mint", "tide", "eclipse"] as const;
export type Edition = (typeof editions)[number];
export function ramp(a: number, b: number, x: number) {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
}
export function shot(mode: Edition, ms: number, clock: PhaseClock) {
  const mint = mode === "mint",
    tide = mode === "tide";
  const release = ms - BURST_MS;
  const exit = ramp(0, tide ? 1360 : mint ? 1100 : 940, release);
  const arrive = ramp(0, FIRST_DETAIL_MS - BURST_MS, release);
  const finish = clock.phase === "done" ? 1 : clock.phase === "flip" ? ramp(0, 0.88, clock.t) : 0;
  const stage = 1 - finish;
  const detail = Math.max(0, (ms - FIRST_DETAIL_MS) / DETAIL_MS);
  const beat = Math.sin(Math.PI * detail);
  const lift = Math.sin(Math.PI * arrive);
  const yaw = mint ? 0.23 * beat : tide ? 0.39 * Math.sin(detail * 2.9) : 0.64 * beat;
  return {
    exit,
    arrive,
    finish,
    stage,
    detail,
    retreat: ramp(60, BURST_MS, ms),
    x: tide ? 0.27 * lift - 0.09 * beat : mint ? 0 : -0.14 * lift,
    y: -0.36 * arrive + (mint ? 0.29 : tide ? 0.43 : 0.12) * lift + 0.045 * beat,
    z: (mint ? 0.4 : tide ? 0.12 : 0.75) * lift + 0.08 * Math.sin(detail * Math.PI * 2),
    roll: tide ? -0.37 * lift + 0.09 * beat : mint ? 0.02 * beat : 0.14 * lift,
    yaw: yaw + (mint ? -0.28 : tide ? 0.58 : -1.45) * (1 - arrive),
    pitch: mint ? -0.19 * lift : tide ? 0.32 * lift : 0.16 * beat,
    width: 0.7 + 0.24 * arrive + (mint ? 0.1 : tide ? 0.05 : 0.16) * lift + 0.045 * beat,
  };
}
