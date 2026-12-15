import { PACK_REST } from "@/lib/rip3d/stage";
import { BURST_MS, FIRST_DETAIL_MS, SETTLE_MS } from "@/lib/rip3d/timeline";

export const openings = ["bloom", "sling", "helix"] as const;
export type Opening = (typeof openings)[number];
const tau = Math.PI * 2;
export function ease(start: number, end: number, t: number) {
  const x = Math.max(0, Math.min(1, (t - start) / (end - start)));
  return x * x * (3 - 2 * x);
}

const landing = { x: 0, y: -0.2, z: 0.5, width: 0.88, pitch: 0, yaw: 0, roll: 0 };
export function pose(mode: Opening, ms: number, drag: number, side: number) {
  const age = ms - BURST_MS;
  const release = ease(0, 660, age);
  const settle = ease(0, SETTLE_MS - BURST_MS, age);
  const arc = Math.sin(Math.PI * settle);
  const wind = ease(0, BURST_MS, ms);
  const recoil = Math.sin(ms / 98) * Math.exp(-ms / 320);
  const effects = ease(0, 0.25, drag) * (1 - ease(2750, FIRST_DETAIL_MS, ms));
  const pull = side * drag * (1 - ease(0, 520, ms));
  const common = { wind, release, effects, age, drag, side };
  if (mode === "bloom") {
    // Bow towards the hand, billow out, then open down the centre.
    const bow = Math.sin(Math.PI * ease(0, 1450, ms));
    const swell = ease(700, 2050, ms);
    const open = ease(0, 480, age);
    return {
      ...common,
      x: side * 0.12 * bow,
      y: PACK_REST.y + 0.08 * recoil + 0.2 * bow - 0.11 * swell,
      z: -0.86 * bow + 0.52 * swell,
      pitch: 0.32 * bow - 0.09 * swell,
      yaw: side * (-0.72 * bow + 0.06 * swell),
      roll: 0.12 * pull - 0.15 * side * bow,
      card:
        ms >= SETTLE_MS
          ? landing
          : {
              x: 0,
              y: -0.2 + 0.06 * (1 - settle) + 0.1 * arc,
              z: 0.06 + 0.44 * settle + 0.46 * arc,
              width: 0.75 + 0.13 * settle,
              pitch: -0.18 * arc,
              yaw: side * 0.16 * arc,
              roll: 0,
            },
      open,
    };
  }
  if (mode === "sling") {
    // Swing across, draw the mouth low, then kick in the opposite direction.
    const swing = Math.sin(Math.PI * ease(0, 1520, ms));
    const load = ease(670, 2130, ms);
    const kick = ease(0, 500, age);
    const lift = ease(0, 440, age);
    const float = ease(360, 800, age);
    return {
      ...common,
      x: side * (-0.27 * swing + 0.07 * load - 0.5 * kick),
      y: PACK_REST.y + 0.37 * swing - 0.59 * load - 2.4 * kick,
      z: -1.68 * swing - 0.62 * load + 0.2 * kick,
      pitch: 0.76 * swing - 0.42 * load - 0.65 * kick,
      yaw: side * (0.52 * swing - 0.14 * load),
      roll: -0.18 * pull + side * (0.65 * swing - 0.13 * load + 0.8 * kick),
      card:
        ms >= SETTLE_MS
          ? landing
          : {
              x: side * (0.07 * (1 - settle) - 0.19 * arc),
              y: -0.63 + 1.17 * lift - 0.74 * float,
              z: -1.05 + 1.55 * settle + 0.42 * arc,
              width: 0.69 + 0.19 * settle,
              pitch: -0.35 * (1 - settle) + 0.62 * arc,
              yaw: side * (0.16 * (1 - settle) - 0.69 * arc),
              roll: side * (-0.12 * (1 - settle) + 0.28 * arc),
            },
      open: kick,
    };
  }
  // A torsion wave winds from the torn corner to the bottom seam.
  const turn = ease(70, 2070, ms);
  const orbit = Math.sin(turn * tau);
  const depth = Math.sin(turn * Math.PI);
  const open = ease(0, 590, age);
  return {
    ...common,
    x: side * 0.19 * orbit,
    y: PACK_REST.y + 0.24 * depth + 0.06 * recoil,
    z: -1.38 * depth - 0.26 * wind,
    pitch: 0.42 * orbit,
    yaw: side * tau * turn - 0.12 * pull,
    roll: 0.14 * pull + side * (0.33 * orbit + 0.1 * wind),
    card:
      ms >= SETTLE_MS
        ? landing
        : {
            x: side * -0.13 * arc,
            y: -0.05 - 0.15 * settle + 0.06 * arc,
            z: -1.02 + 1.52 * ease(390, SETTLE_MS - BURST_MS, age),
            width: 0.76 + 0.12 * settle,
            pitch: 0.17 * arc,
            yaw: side * (-0.38 * (1 - settle) + 0.91 * arc),
            roll: side * (0.1 * (1 - settle) - 0.24 * arc),
          },
    open,
  };
}
export type Pose = ReturnType<typeof pose>;
