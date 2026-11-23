/** A thin bar: `fraction` of the track filled, 0 to 1. Decorative; the numbers beside it say the same. */
export function Meter({ fraction, className = "" }: { fraction: number; className?: string }) {
  const pct = Math.round(Math.min(1, Math.max(0, Number.isFinite(fraction) ? fraction : 0)) * 100);
  return (
    <div className={`meter ${className}`.trim()} aria-hidden="true">
      <span style={{ width: `${pct}%` }} />
    </div>
  );
}
