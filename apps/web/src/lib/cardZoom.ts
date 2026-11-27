/** A box on screen, as `getBoundingClientRect` gives it. */
export type Box = { x: number; y: number; width: number; height: number };

/**
 * The transform that draws a picture laid out at `at` over the box `over` instead: centre on centre, scaled by width. The
 * zoomed Card starts as this transform over the small Card and plays to none, and plays back to it when it closes, so the
 * Card seems to lift out of the page and settle back into it.
 */
export function flipTransform(over: Box, at: Box): string {
  const scale = at.width > 0 ? over.width / at.width : 1;
  const dx = over.x + over.width / 2 - (at.x + at.width / 2);
  const dy = over.y + over.height / 2 - (at.y + at.height / 2);
  return `translate(${round(dx)}px, ${round(dy)}px) scale(${round(scale, 4)})`;
}

const round = (n: number, places = 2) => Math.round(n * 10 ** places) / 10 ** places;

/** A press that moved less than this (px) is a tap, which closes the zoomed Card; more is a drag. */
export const TAP_SLOP = 8;
