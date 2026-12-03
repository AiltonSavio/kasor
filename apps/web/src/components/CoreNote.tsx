import { oneInN } from "@/lib/coreShare";
import { commonRange, epicOdds, formatOdds, formatRange, type Pack } from "@/lib/packs";
import { Info } from "./Info";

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
