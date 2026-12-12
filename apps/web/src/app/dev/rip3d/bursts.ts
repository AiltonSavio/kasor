import type { BurstStudy } from "@/components/rip3d/rip-scene";
import { FLIGHT_MS, fragmentFlight } from "@/lib/rip3d/burst";
import { POUCH } from "@/lib/rip3d/pouch";

// Keep the existing impulse, drag and gravity. Redirect the same pieces of foil.
function impulse(t: number) {
  const seconds = (t * FLIGHT_MS) / 1000;
  return 1 - Math.exp(-3.8 * seconds);
}

export const bursts = {
  split: {
    flight(panel, i, t) {
      const f = fragmentFlight(panel, i, t);
      const side = panel.centre.u < 0.5 ? -1 : 1;
      const spread = impulse(t);
      return {
        ...f,
        x: side * (1.04 + Math.abs(f.x) * 0.5) * spread,
        y: f.y * 0.58,
        yaw: side * 2.6 * spread + f.yaw * t,
        pitch: f.pitch * spread * 0.5,
        roll: f.roll * 0.42 * spread,
      };
    },
    card(k) {
      const arc = Math.sin(Math.PI * k) ** 2;
      return { x: 0, y: 0, z: 0.26 * arc, pitch: -0.18 * arc, yaw: -0.22 * (1 - k) ** 2, roll: 0 };
    },
  },
  lift: {
    flight(panel, i, t) {
      const f = fragmentFlight(panel, i, t);
      const spread = impulse(t);
      const side = panel.centre.u < 0.5 ? -1 : 1;
      return {
        ...f,
        x: f.x * 0.65 + side * 0.48 * spread,
        y: -spread * (0.84 + panel.centre.v * 0.6) - 2.7 * t * t,
        pitch: -2.3 * spread + f.pitch * t,
        roll: f.roll * spread,
      };
    },
    card(k) {
      const arc = Math.sin(Math.PI * k) ** 2;
      return { x: 0, y: 0.48 * arc, z: -0.28 * arc, pitch: 0.53 * arc, yaw: 0.3 * arc, roll: -0.14 * arc };
    },
  },
  spin: {
    flight(panel, i, t) {
      const f = fragmentFlight(panel, i, t);
      const spread = impulse(t);
      const x = panel.centre.u - 0.5;
      const y = (panel.centre.v - 0.5) * POUCH.height;
      const angle = Math.atan2(y, x) + 1.7 * spread;
      const radius = Math.hypot(x, y) + spread * (1.34 + 0.24 * Math.sin(i));
      return {
        ...f,
        x: radius * Math.cos(angle) - x,
        y: radius * Math.sin(angle) - y - 1.6 * t * t,
        pitch: f.pitch * spread,
        roll: 2.4 * spread + f.roll * t,
      };
    },
    card(k) {
      const arc = Math.sin(Math.PI * k) ** 2;
      return {
        x: 0.16 * arc,
        y: 0,
        z: -0.12 * arc,
        pitch: 0,
        yaw: -1.25 * (1 - k) ** 2,
        roll: -0.52 * (1 - k) ** 2,
      };
    },
  },
} satisfies Record<string, BurstStudy>;
