/** How far a bottom sheet follows the finger: down freely, never above its resting place. */
export const sheetOffset = (dy: number): number => Math.max(0, dy);

/** Past this drag (a third of the sheet, between 80 and 160 px) a release closes it. */
export const closeThreshold = (sheetHeight: number): number => Math.min(160, Math.max(80, sheetHeight / 3));

/** A release closes the sheet after a long drag, or a short quick flick down; otherwise it snaps back. `velocity` is px per ms, down positive. */
export function releaseCloses(dy: number, velocity: number, sheetHeight: number): boolean {
  if (dy >= closeThreshold(sheetHeight)) return true;
  return dy > 32 && velocity > 0.6;
}
