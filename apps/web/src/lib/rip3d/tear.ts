/** How the Player tears the top seal: a drag across the top, a tap, or a short drag that mends. All pure. */

/** The far corner counts as reached a little before the very edge, so a finger that stops short still finishes. */
export const DONE_AT = 0.96;
/** A tap, or a drag let go past halfway, tears the rest by itself in this long (from the corner to the other). */
export const AUTO_TEAR_MS = 700;
const MEND_MS = 320;
/** A drag that starts in the middle of the top decides its corner by the first move, once the finger moved this far. */
const MOVE_PX = 6;
const NEAR_CORNER = 0.35;

export type Side = "left" | "right";
export type Tear = { side: Side; progress: number };

/** The corner the tear starts from: the nearer one, or in the middle the one behind the first move. */
export function grabSide(downFraction: number, firstMovePx: number): Side | undefined {
  if (downFraction <= NEAR_CORNER) return "left";
  if (downFraction >= 1 - NEAR_CORNER) return "right";
  if (Math.abs(firstMovePx) < MOVE_PX) return undefined;
  return firstMovePx > 0 ? "left" : "right";
}

export const startTear = (side: Side): Tear => ({ side, progress: 0 });

const clamp01 = (x: number) => Math.min(1, Math.max(0, x));

/** The finger is at `xFraction` of the pack's width: the tear has come as far from its corner, and never goes back. */
export function tearMove(tear: Tear, xFraction: number): Tear {
  const across = tear.side === "left" ? xFraction : 1 - xFraction;
  const progress = Math.max(tear.progress, clamp01(across));
  return { side: tear.side, progress: progress >= DONE_AT ? 1 : progress };
}

/** Letting go: a tap, or a drag past halfway, tears the rest by itself; a short drag mends back. */
export function releaseOutcome(progress: number, moved: boolean): "auto" | "mend" {
  if (!moved) return "auto";
  return progress >= 0.5 ? "auto" : "mend";
}

/** The tear going on by itself (to the far corner) or mending (back to the start) for `dtMs`. */
export function tearAutoStep(tear: Tear, dtMs: number, mode: "finish" | "mend" = "finish"): Tear {
  const delta = mode === "finish" ? dtMs / AUTO_TEAR_MS : -dtMs / MEND_MS;
  return { side: tear.side, progress: clamp01(tear.progress + delta) };
}
