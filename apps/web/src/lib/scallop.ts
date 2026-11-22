/**
 * The wavy-edged shape behind the Card: a rounded rectangle-ish superellipse whose radius swells and dips around
 * the edge. Returns an SVG path inside a `width` by `height` box.
 */
export function scallopPath(width: number, height: number, lobes = 15, depth = 0.032, steps = 240): string {
  const cx = width / 2;
  const cy = height / 2;
  const a = width / 2 / (1 + depth * 1.4);
  const b = height / 2 / (1 + depth * 1.4);
  const n = 2.7;
  const points: string[] = [];
  for (let i = 0; i < steps; i++) {
    const t = (i / steps) * Math.PI * 2;
    const c = Math.cos(t);
    const s = Math.sin(t);
    const x = Math.sign(c) * Math.abs(c) ** (2 / n);
    const y = Math.sign(s) * Math.abs(s) ** (2 / n);
    const swell = 1 + depth * (Math.cos(lobes * t) + 0.12 * Math.cos((lobes + 5) * t + 1));
    points.push(`${(cx + a * x * swell).toFixed(1)} ${(cy + b * y * swell).toFixed(1)}`);
  }
  return `M${points.join("L")}Z`;
}
