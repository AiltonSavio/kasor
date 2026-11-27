import type { ReactNode, Ref } from "react";
import { type Rgb, stageGlow } from "@/lib/carousel";

/**
 * The vault a pack stands in, the same on the main page and on a pack's own page: the blurred vault door behind, the floor, the
 * spotlight from above and the pack's own light. Its size comes from `--stage-h` on the element (the carousel's height, or the
 * pack page's art); what stands on it is its children. The carousel repaints the light as packs pass (`lightRef`); a still stage
 * takes one `glow`.
 */
export function VaultStage({
  className,
  glow,
  lightRef,
  spotlight = true,
  children,
}: {
  className?: string;
  /** The overhead spotlight; a pack's own page has none (Ailton, 2026-11-26: "remove the little light above the pack"). */
  spotlight?: boolean;
  glow?: Rgb;
  lightRef?: Ref<HTMLDivElement>;
  children: ReactNode;
}) {
  return (
    <div className={className ? `vault-stage ${className}` : "vault-stage"}>
      <div className="stage-door" aria-hidden="true" />
      <div className="stage-floor" aria-hidden="true" />
      {spotlight ? <div className="vault-beam" aria-hidden="true" /> : null}
      <div
        className="stage-light"
        ref={lightRef}
        style={glow ? { background: stageGlow(glow) } : undefined}
        aria-hidden="true"
      />
      {children}
    </div>
  );
}
