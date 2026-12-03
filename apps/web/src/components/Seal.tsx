import { SEAL_COLOURS, SEAL_EDGE, SEAL_K, SEAL_VIEW } from "@/lib/seal";

export function Seal({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox={`0 0 ${SEAL_VIEW} ${SEAL_VIEW}`} aria-hidden="true" focusable="false">
      <path fill={SEAL_COLOURS.brass} d={SEAL_EDGE} />
      <path fill={SEAL_COLOURS.ink} d={SEAL_K} />
    </svg>
  );
}

export function SaleSeal({ amount }: { amount?: string }) {
  return (
    <svg
      className="sale-seal"
      viewBox={`0 0 ${SEAL_VIEW} ${SEAL_VIEW}`}
      role="img"
      aria-label={amount ? `Sold for ${amount}` : undefined}
      aria-hidden={amount ? undefined : true}
      focusable="false"
      textAnchor="middle"
      fill={SEAL_COLOURS.ink}
    >
      <path fill={SEAL_COLOURS.brass} d={SEAL_EDGE} />
      <text x="32" y="26" fontSize="8.5" fontWeight="600">
        Sold for
      </text>
      <text x="32" y="44" fontSize={amount ? Math.min(20, 88 / amount.length) : 20} fontWeight="800">
        {amount ?? "…"}
      </text>
    </svg>
  );
}
