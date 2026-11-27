import { SEAL_COLOURS, SEAL_EDGE, SEAL_K, SEAL_VIEW } from "@/lib/seal";

/** The Kasor seal, brass with an ink K, inline so it takes the size of its box (the header sets it to the wordmark's cap height). */
export function Seal({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox={`0 0 ${SEAL_VIEW} ${SEAL_VIEW}`} aria-hidden="true" focusable="false">
      <path fill={SEAL_COLOURS.brass} d={SEAL_EDGE} />
      <path fill={SEAL_COLOURS.ink} d={SEAL_K} />
    </svg>
  );
}
