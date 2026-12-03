// The float of a pack in the carousel, moved by whole device pixels. At a part-pixel offset the browser draws a moving layer
// blended between two rows of pixels: the fine lines of a pack's engraving lost up to 38% of their contrast and got it back at
// every whole pixel, which shimmered as the pack bobbed (the Seeker, 2026-11-29). So the pack rests on a device pixel and
// jumps to the next, at the times an eased bob would cross from one to the other.

const BELOW = 2;
const TRAVEL = 6;

export type FloatMotion = {
  from: string;
  to: string;
  easing: string;
};

export function floatMotion(ratio: number | undefined): FloatMotion | undefined {
  if (ratio === undefined || !Number.isFinite(ratio) || ratio < 2) return undefined;
  const start = Math.round(BELOW * ratio);
  const jumps = Math.round(TRAVEL * ratio);
  const stops = ["0"];
  for (let k = 1; k <= jumps; k++) {
    const at = ((Math.acos(1 - (2 * k - 1) / jumps) / Math.PI) * 100).toFixed(3);
    stops.push(`${((k - 1) / jumps).toFixed(5)} ${at}%`, `${(k / jumps).toFixed(5)} ${at}%`);
  }
  stops.push("1");
  return {
    from: `${start / ratio}px`,
    to: `${(start - jumps) / ratio}px`,
    easing: `linear(${stops.join(", ")})`,
  };
}

/**
 * The float for this browser: `floatMotion` for its screen, where the browser knows the `linear()` easing the jumps are
 * written in. Where it does not (Safari before 17.2) that easing would be dropped for the default `ease`, so nothing is set
 * and the float stays the plain `ease-in-out` bob.
 */
export function floatMotionIn(browser: {
  devicePixelRatio: number;
  CSS?: { supports(property: string, value: string): boolean };
}): FloatMotion | undefined {
  if (!browser.CSS?.supports("animation-timing-function", "linear(0, 1)")) return undefined;
  return floatMotion(browser.devicePixelRatio);
}
