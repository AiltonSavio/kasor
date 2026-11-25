export type Box = { left: number; width: number; top: number; bottom: number };

const MARGIN = 12;
const GAP = 8;

/**
 * Where a popover opens relative to its button: its `left` as an offset from the button's left edge, centred on the button but
 * kept `MARGIN` px inside the viewport, and whether it goes above the button because there is no room below.
 */
export function popoverPlacement(
  button: Box,
  pop: { width: number; height: number },
  viewport: { width: number; height: number },
): { left: number; above: boolean; originX: number } {
  const centred = button.left + button.width / 2 - pop.width / 2;
  const maxLeft = Math.max(MARGIN, viewport.width - MARGIN - pop.width);
  const absolute = Math.min(Math.max(centred, MARGIN), maxLeft);
  const roomBelow = viewport.height - button.bottom - GAP;
  const above = pop.height > roomBelow && button.top - GAP > roomBelow;
  const left = Math.round(absolute - button.left);
  // where the button is along the popover, so it grows out of the button
  return { left, above, originX: Math.round(button.width / 2 - left) };
}
