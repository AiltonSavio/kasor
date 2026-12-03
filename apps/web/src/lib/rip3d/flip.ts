const clamp01 = (x: number) => Math.min(1, Math.max(0, x));

export function easeInOutBack(x: number, c = 1.25): number {
  const k = clamp01(x);
  const c2 = c * 1.525;
  return k < 0.5
    ? ((2 * k) ** 2 * ((c2 + 1) * 2 * k - c2)) / 2
    : ((2 * k - 2) ** 2 * ((c2 + 1) * (k * 2 - 2) + c2) + 2) / 2;
}

export function easeOutBack(x: number, c = 1.7): number {
  const k = clamp01(x) - 1;
  return 1 + (c + 1) * k ** 3 + c * k ** 2;
}

export const FLIP = { gatherUntil: 0.14, turnUntil: 0.74 } as const;

export function flipMotion(t: number) {
  const k = clamp01(t);
  const u = clamp01((k - 0.1) / (FLIP.turnUntil - 0.1));
  const after = clamp01((k - FLIP.turnUntil) / (1 - FLIP.turnUntil));
  const wobble = 0.018 * Math.sin(2 * Math.PI * after) * (1 - after);
  return {
    turn: easeInOutBack(u) + wobble,
    sweep: u,
    shine: u >= 1 || u <= 0 ? 0 : Math.sin(Math.PI * u) ** 1.5,
    lunge: u >= 1 || u <= 0 ? 0 : Math.sin(Math.PI * u),
    crown: k >= 1 ? 1 : k <= 0.3 ? 0 : easeOutBack((k - 0.3) / 0.58),
    glass: 1 - clamp01((k - 0.7) / 0.28),
  };
}
