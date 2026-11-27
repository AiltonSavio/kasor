/** How far a bottom sheet follows the finger: 1:1 downwards, and damped to half (at most 40 px) above its resting place. */
export const sheetOffset = (dy: number): number => (dy >= 0 ? dy : Math.max(-40, dy * 0.5));

/** A drag past 40% of the sheet's height closes it on release. */
export const closeThreshold = (sheetHeight: number): number => sheetHeight * 0.4;

/** A quick flick down (faster than this, px per ms) closes the sheet even after a short drag. */
export const FLICK_VELOCITY = 0.11;

/** A release closes the sheet after a drag past 40% of its height, or a quick flick down; otherwise it snaps back. `velocity` is px per ms, down positive. */
export function releaseCloses(dy: number, velocity: number, sheetHeight: number): boolean {
  if (dy >= closeThreshold(sheetHeight)) return true;
  return dy > 32 && velocity > FLICK_VELOCITY;
}

/** The dim behind the sheet follows the drag: full at rest, gone when the sheet has been dragged its whole height. */
export const backdropLevel = (dy: number, sheetHeight: number): number =>
  sheetHeight <= 0 ? 1 : Math.max(0, 1 - Math.max(0, dy) / sheetHeight);
