export type Box = { x: number; y: number; width: number; height: number };

export function flipTransform(over: Box, at: Box): string {
  const scale = at.width > 0 ? over.width / at.width : 1;
  const dx = over.x + over.width / 2 - (at.x + at.width / 2);
  const dy = over.y + over.height / 2 - (at.y + at.height / 2);
  return `translate(${round(dx)}px, ${round(dy)}px) scale(${round(scale, 4)})`;
}

const round = (n: number, places = 2) => Math.round(n * 10 ** places) / 10 ** places;

export const TAP_SLOP = 8;
