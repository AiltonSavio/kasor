import { oneInN } from "@/lib/coreShare";

/** One line near the odds when some pulls from a pack cannot be borrowed against: nothing when every pull can. */
export function CoreNote({ share }: { share: number | undefined }) {
  const n = oneInN(share);
  if (n === undefined) return null;
  return (
    <p className="muted core-note">
      About 1 in {n} pulls from this pack can be sold back but not borrowed against.
    </p>
  );
}
