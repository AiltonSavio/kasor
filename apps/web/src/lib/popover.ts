export type Box = { left: number; width: number; top: number; bottom: number };

const MARGIN = 12;
const GAP = 8;

/** Position in viewport coordinates, leaving the actions below the button clear. */
export function popoverPlacement(
  button: Box,
  pop: { width: number; height: number },
  viewport: { width: number; height: number },
  bar?: Box,
): { left: number; top: number; above: boolean; originX: number } {
  const centred = button.left + button.width / 2 - pop.width / 2;
  const maxLeft = Math.max(MARGIN, viewport.width - MARGIN - pop.width);
  const left = Math.min(Math.max(centred, MARGIN), maxLeft);
  const barBelow =
    bar &&
    bar.top < viewport.height &&
    bar.bottom > button.bottom &&
    bar.left < left + pop.width &&
    bar.left + bar.width > left;
  const roomBelow = (barBelow ? bar.top : viewport.height) - button.bottom - GAP;
  const above = pop.height > roomBelow && (barBelow || button.top - GAP > roomBelow);
  const top = above ? button.top - GAP - pop.height : button.bottom + GAP;
  return {
    left: Math.round(left),
    top: Math.max(0, Math.min(top, viewport.height - pop.height)),
    above,
    originX: Math.round(button.left + button.width / 2 - left),
  };
}
