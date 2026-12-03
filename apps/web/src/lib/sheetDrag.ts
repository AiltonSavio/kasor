export const sheetOffset = (dy: number): number => (dy >= 0 ? dy : Math.max(-40, dy * 0.5));

export const closeThreshold = (sheetHeight: number): number => sheetHeight * 0.4;

export const FLICK_VELOCITY = 0.11;

export function releaseCloses(dy: number, velocity: number, sheetHeight: number): boolean {
  if (dy >= closeThreshold(sheetHeight)) return true;
  return dy > 32 && velocity > FLICK_VELOCITY;
}

export const backdropLevel = (dy: number, sheetHeight: number): number =>
  sheetHeight <= 0 ? 1 : Math.max(0, 1 - Math.max(0, dy) / sheetHeight);
