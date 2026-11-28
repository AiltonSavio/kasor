import { oneInN } from "@/lib/coreShare";
import { commonRange, epicOdds, formatOdds, formatRange, type Pack } from "@/lib/packs";
import { Info } from "./Info";

/**
 * The info button that ends every pack's facts line: what its common range and Epic odds mean, and, when some pulls cannot be
 * borrowed against, how often. Every pack has one, so the line looks the same from pack to pack.
 */
export function CoreNote({ pack }: { pack: Pack }) {
  const common = pack.tiers.find((t) => t.key === "common");
  const { from, to } = commonRange(pack);
  const n = oneInN(pack.coreShare);
  return (
    <Info label="what these figures mean">
      Common: {formatOdds(common?.odds ?? 0)} of pulls, worth {formatRange(from, to)} each. Epic:{" "}
      {formatOdds(epicOdds(pack))} of pulls.
      {pack.unsupportedObserved && " This pack has included Cards you can’t borrow against."}
      {n !== undefined &&
        ` Based on the sample, about 1 in ${n} pulls may yield a Card you can’t borrow against.`}
    </Info>
  );
}
