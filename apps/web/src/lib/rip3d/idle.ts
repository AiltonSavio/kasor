/**
 * The whole pack's slow movement while it waits to be torn (ticket 57: "the pack standing almost still"): it floats and turns a
 * little either way so its foil catches the light. `awake` (0 to 1) brings it in from rest, so its first frame is exactly the
 * flat pack it replaces; `calm` (0 to 1) stills it under the finger so the tear is steady.
 */
export function idleMotion(
  seconds: number,
  awake: number,
  calm: number,
): { y: number; rotX: number; rotY: number } {
  const k = awake * (1 - 0.85 * calm);
  if (k === 0) return { y: 0, rotX: 0, rotY: 0 };
  const s = seconds;
  return {
    y: k * (0.035 * Math.sin(s * 0.9) + 0.008 * Math.sin(s * 2.1 + 0.6)),
    rotX: k * 0.045 * Math.sin(s * 0.55 + 1),
    rotY: k * (0.19 * Math.sin(s * 0.62) + 0.035 * Math.sin(s * 1.37 + 2)),
  };
}

const GLINT_CYCLE_S = 4.2;
const GLINT_S = 1.3;

/**
 * A band of light crossing the waiting pack's foil now and then, from its top left to its bottom right: `at` is where the band
 * is along that diagonal (0 to 1) and `strength` how much it adds. A sheen on the foil, never a point of light.
 */
export function foilGlint(seconds: number): { at: number; strength: number } {
  const t = (seconds % GLINT_CYCLE_S) - (GLINT_CYCLE_S - GLINT_S);
  if (t <= 0) return { at: -1, strength: 0 };
  const k = t / GLINT_S;
  return { at: -0.15 + 1.3 * k, strength: 0.17 * Math.sin(Math.PI * k) };
}
