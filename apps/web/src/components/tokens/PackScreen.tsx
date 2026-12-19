import type { ReactNode } from "react";
import type { Pack } from "@/lib/packs";
import { PackFacts } from "../PackFacts";
import { PackScreenShell } from "../PackScreenShell";
import { PackTabs } from "../PackTabs";
import { PinnedBar } from "../PinnedBar";

/** One Pack's own screen on a token's page: its name and facts, the Pack large on the stage, what is inside, Rip pinned. */
export function PackScreen({
  pack,
  back,
  mark,
  rip,
  art,
}: {
  pack: Pack;
  back: string;
  /** The token's small logo beside the back arrow. */
  mark: ReactNode;
  /** The Rip button with whatever it has to say under it. */
  rip: ReactNode;
  art: ReactNode;
}) {
  return (
    <PackScreenShell back={back} mark={mark}>
      <h2 className="pack-title">{pack.name}</h2>
      <PackFacts pack={pack} sellBack />
      {art}
      <PackTabs key={pack.code} pack={pack} />
      <PinnedBar className="rip-bar">{rip}</PinnedBar>
    </PackScreenShell>
  );
}
