/**
 * The turn onto the face and the landing, as one piece of choreography over the flip phase (t from 0 to 1): the slab leans
 * back to gather itself, turns through a sweep of reflection, overshoots a little and settles, and the crown rides up to the
 * top with the same motion a beat behind. Every value ends exactly where the Reveal draws it.
 */
const clamp01 = (x: number) => Math.min(1, Math.max(0, x));

/** Ease in and out with a pull-back at the start and an overshoot at the end. */
export function easeInOutBack(x: number, c = 1.25): number {
  const k = clamp01(x);
  const c2 = c * 1.525;
  return k < 0.5
    ? ((2 * k) ** 2 * ((c2 + 1) * 2 * k - c2)) / 2
    : ((2 * k - 2) ** 2 * ((c2 + 1) * (k * 2 - 2) + c2) + 2) / 2;
}

/** The crown: ease out with an overshoot, so it climbs past the top a little and drops onto it. */
export function easeOutBack(x: number, c = 1.7): number {
  const k = clamp01(x) - 1;
  return 1 + (c + 1) * k ** 3 + c * k ** 2;
}

export const FLIP = { gatherUntil: 0.14, turnUntil: 0.74 } as const;

export function flipMotion(t: number) {
  const k = clamp01(t);
  const u = clamp01((k - 0.1) / (FLIP.turnUntil - 0.1));
  // After the turn lands, a small damped wobble finishes it; it is exactly zero at the end.
  const after = clamp01((k - FLIP.turnUntil) / (1 - FLIP.turnUntil));
  const wobble = 0.018 * Math.sin(2 * Math.PI * after) * (1 - after);
  return {
    /** 0 back-first, 1 face on; goes below 0 as it gathers and above 1 as it overshoots. */
    turn: easeInOutBack(u) + wobble,
    /** How far through the sweep of reflection (a bell over the turn). */
    sweep: u,
    shine: u >= 1 || u <= 0 ? 0 : Math.sin(Math.PI * u) ** 1.5,
    /** The slab comes toward the viewer through the turn and returns. */
    lunge: u >= 1 || u <= 0 ? 0 : Math.sin(Math.PI * u),
    /** The crown's climb to the top, with its overshoot, a beat after the turn begins. */
    crown: k >= 1 ? 1 : k <= 0.3 ? 0 : easeOutBack((k - 0.3) / 0.58),
    /** The case's glass melts into the picture at the end. */
    glass: 1 - clamp01((k - 0.7) / 0.28),
  };
}
