import { scallopPath } from "@/lib/scallop";

const SIZE = 100;
const PATH = scallopPath(SIZE, SIZE, 14, 0.035);

/** The amber scalloped badge: a label over an amount, e.g. "Buyback Price" over "$51". */
export function Badge({ label, amount, className }: { label: string; amount: string; className?: string }) {
  return (
    <div className={`badge ${className ?? ""}`}>
      <svg viewBox={`0 0 ${SIZE} ${SIZE}`} aria-hidden="true" focusable="false">
        <path d={PATH} />
      </svg>
      <p
        className={
          amount.length > 7 ? "badge-text long" : amount.length > 5 ? "badge-text mid" : "badge-text"
        }
      >
        <span className="badge-label">{label}</span>
        <span className="badge-amount">{amount}</span>
      </p>
    </div>
  );
}
