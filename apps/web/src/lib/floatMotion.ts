// The float of a pack in the carousel, moved by whole device pixels. At a part-pixel offset the browser draws a moving layer
// blended between two rows of pixels: the fine lines of a pack's engraving lost up to 38% of their contrast and got it back at
// every whole pixel, which shimmered as the pack bobbed (the Seeker, 2026-11-29). So the pack rests on a device pixel and
// jumps to the next, at the times an eased bob would cross from one to the other.

/** The bob: from 2 px below its place to 4 px above (`@keyframes float`). */
const BELOW = 2;
const TRAVEL = 6;

export type FloatMotion = {
  /** Where the bob starts and ends, each a whole number of device pixels from the pack's place. */
  from: string;
  to: string;
  /** A CSS easing that holds the pack on each device pixel between the two and jumps to the next, slow at both ends. */
  easing: string;
};

/**
 * The float for a screen with `ratio` device pixels to a CSS pixel. Undefined where a device pixel is larger than half a CSS
 * pixel (a jump of one would show as a tick) or the ratio is unknown: the float is then the plain eased bob.
 */
export function floatMotion(ratio: number | undefined): FloatMotion | undefined {
  if (ratio === undefined || !Number.isFinite(ratio) || ratio < 2) return undefined;
  const start = Math.round(BELOW * ratio);
  const jumps = Math.round(TRAVEL * ratio);
  const stops = ["0"];
  for (let k = 1; k <= jumps; k++) {
    // the moment a sine ease is half way between level k - 1 and level k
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
