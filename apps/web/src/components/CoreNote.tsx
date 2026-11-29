import { oneInN } from "@/lib/coreShare";
import { commonRange, epicOdds, formatOdds, formatRange, type Pack } from "@/lib/packs";
import { Info } from "./Info";

/**
 * The sentence about Cards that cannot be borrowed against. It says "compressed" only when every unsupported pull behind the
 * figure is a compressed NFT, so with pNFT lending off (when the unsupported Cards are pNFTs) it names no standard.
 */
function limitSentence(pack: Pack, n: number | undefined): string | undefined {
  const some = pack.unsupportedObserved || n !== undefined;
  if (!some) return undefined;
  const rated = n !== undefined && pack.coreShareFrom === "pulls";
  if (pack.compressedOnly) {
    return rated
      ? `About 1 in ${n} pulls here is a compressed Card. You can keep or sell it back, but not borrow against it.`
      : "Some pulls here are compressed Cards. You can keep or sell them back, but not borrow against them.";
  }
  const cannot = pack.includesUnconfirmed ? "may not be able to borrow against" : "not borrow against";
  return rated
    ? `About 1 in ${n} pulls here is a Card you can keep or sell back, but ${cannot}.`
    : `Some pulls here are Cards you can keep or sell back, but ${cannot}.`;
}

/**
 * The info button that ends every pack's facts line: what its common range and Epic odds mean, and, when some pulls cannot be
 * borrowed against, what they are and what can still be done with them. A rate is stated only when it rests on at least
 * `MIN_STATED_PULLS` recent pulls; a rate read off the tier sample is not. Every pack has one, so the line looks the same from pack to pack.
 */
export function CoreNote({ pack }: { pack: Pack }) {
  const common = pack.tiers.find((t) => t.key === "common");
  const { from, to } = commonRange(pack);
  const limit = limitSentence(pack, oneInN(pack.coreShare));
  return (
    <Info label="what these figures mean">
      Common: {formatOdds(common?.odds ?? 0)} of pulls, worth {formatRange(from, to)} each. Epic:{" "}
      {formatOdds(epicOdds(pack))} of pulls.
      {limit && ` ${limit}`}
    </Info>
  );
}
