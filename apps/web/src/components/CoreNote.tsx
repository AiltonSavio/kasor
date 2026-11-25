import { oneInN } from "@/lib/coreShare";
import { Info } from "./Info";

/** An info button beside a pack's facts when some pulls cannot be borrowed against: nothing when every pull can. */
export function CoreNote({ share }: { share: number | undefined }) {
  const n = oneInN(share);
  if (n === undefined) return null;
  return (
    <Info label="what can be borrowed against">
      About 1 in {n} pulls from this pack can be sold back but not borrowed against.
    </Info>
  );
}
