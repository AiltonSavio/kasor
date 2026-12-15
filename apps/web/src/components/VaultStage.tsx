import type { ReactNode, Ref } from "react";
import { type Rgb, stageGlow } from "@/lib/carousel";
import { preloadVault } from "@/lib/stageArt";

export function VaultStage({
  className,
  glow,
  lightRef,
  spotlight = true,
  children,
}: {
  className?: string;
  spotlight?: boolean;
  glow?: Rgb;
  lightRef?: Ref<HTMLDivElement>;
  children: ReactNode;
}) {
  preloadVault(spotlight ? ["door", "floor", "beam"] : ["door", "floor"]);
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
