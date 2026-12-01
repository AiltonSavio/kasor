"use client";

import { useSplitQuestions } from "@/lib/packSplit/useSplitQuestions";
import type { Pack } from "@/lib/packs";
import { splitPackPath } from "@/lib/routes";
import { Button } from "./Button";

/**
 * A pack's actions: Rip, and beside it Split (ticket 77) where Pack Splits run and the pack has questions to split on. Split
 * opens the pack's split screen; the main screen and the pack's own page show the same pair.
 */
export function RipButtons({
  pack,
  rip,
}: {
  pack: Pack;
  rip: { label: string; disabled: boolean; onRip: (pack: Pack) => void };
}) {
  const questions = useSplitQuestions(pack.code);
  const canSplit = (questions?.length ?? 0) > 0;
  return (
    <div className={canSplit ? "rip-actions with-split" : "rip-actions"}>
      <Button variant="primary" className="rip" disabled={rip.disabled} onClick={() => rip.onRip(pack)}>
        {rip.label}
      </Button>
      {canSplit ? (
        <Button href={splitPackPath(pack.code)} className="split-entry">
          Split
        </Button>
      ) : null}
    </div>
  );
}
