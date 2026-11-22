const W = 400;
const H = 140;
const ROWS = 9;
const COLUMNS = 15;

/** Evenly spaced columns that meet at a vanishing point on the horizon, and rows that bunch up towards it. */
function gridLines(): string[] {
  const lines: string[] = [];
  const vanishingX = W / 2;
  for (let i = -COLUMNS; i <= COLUMNS; i++) {
    lines.push(`M${vanishingX} 0L${vanishingX + i * 70} ${H}`);
  }
  for (let r = 1; r <= ROWS; r++) {
    const y = H * (r / ROWS) ** 2;
    lines.push(`M0 ${y.toFixed(1)}H${W}`);
  }
  return lines;
}

const GRID = gridLines().join("");

/** The grid floor: a receding grid under everything, with one faint price line across it. Decoration only. */
export function Floor() {
  return (
    <div className="floor" aria-hidden="true">
      <svg
        className="grid"
        viewBox={`0 0 ${W} ${H}`}
        preserveAspectRatio="none"
        aria-hidden="true"
        focusable="false"
      >
        <path className="grid-lines" d={GRID} />
      </svg>
      <svg
        className="trace"
        viewBox="0 0 400 100"
        preserveAspectRatio="none"
        aria-hidden="true"
        focusable="false"
      >
        <polyline points="0,92 40,78 70,84 110,60 150,66 190,44 230,52 270,30 310,40 350,14 400,6" />
      </svg>
    </div>
  );
}
