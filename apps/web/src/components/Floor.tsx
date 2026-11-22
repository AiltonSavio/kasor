/** The grid floor with one faint price line across it. Decoration only. */
export function Floor() {
  return (
    <div className="floor" aria-hidden="true">
      <div className="grid" />
      <svg
        className="trace"
        aria-hidden="true"
        viewBox="0 0 400 100"
        preserveAspectRatio="none"
        focusable="false"
      >
        <polyline points="0,92 40,78 70,84 110,60 150,66 190,44 230,52 270,30 310,40 350,14 400,6" />
      </svg>
    </div>
  );
}
