import { oneInN } from "@/lib/coreShare";
import { commonRange, epicOdds, formatOdds, formatRange, type Pack } from "@/lib/packs";
import { Info } from "./Info";

const KEEP_OR_SELL = "You can keep or sell them back, but not borrow against them.";

/**
 * The info button that ends every pack's facts line: what its common range and Epic odds mean, and, when some pulls cannot be
 * borrowed against, what they are and what can still be done with them. A rate is stated only when it rests on at least
 * `MIN_STATED_PULLS` recent pulls; a rate read off the tier sample is not. Every pack has one, so the line looks the same from pack to pack.
 */
export function CoreNote({ pack }: { pack: Pack }) {
  const common = pack.tiers.find((t) => t.key === "common");
  const { from, to } = commonRange(pack);
  const n = oneInN(pack.coreShare);
  return (
    <Info label="what these figures mean">
      Common: {formatOdds(common?.odds ?? 0)} of pulls, worth {formatRange(from, to)} each. Epic:{" "}
      {formatOdds(epicOdds(pack))} of pulls.
      {n !== undefined && pack.coreShareFrom === "pulls"
        ? ` About 1 in ${n} pulls here is a compressed Card. ${KEEP_OR_SELL}`
        : (pack.unsupportedObserved || n !== undefined) &&
          ` Some pulls here are compressed Cards. ${KEEP_OR_SELL}`}
    </Info>
  );
}
