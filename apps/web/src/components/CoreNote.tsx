import { oneInN } from "@/lib/coreShare";
import type { Pack } from "@/lib/packs";
import { Info } from "./Info";
import { usePageOffers } from "./PageOffers";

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

/** The (i) on a pack's facts line, there only where the page offers Borrow and some pulls cannot be borrowed against. */
export function CoreNote({ pack }: { pack: Pack }) {
  const { borrow } = usePageOffers();
  const limit = borrow ? limitSentence(pack, oneInN(pack.coreShare)) : undefined;
  return limit ? <Info label="Cards you cannot borrow against">{limit}</Info> : null;
}
