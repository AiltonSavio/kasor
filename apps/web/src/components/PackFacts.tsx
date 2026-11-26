import { commonRange, formatPrice, formatRange, type Pack } from "@/lib/packs";
import { CoreNote } from "./CoreNote";

/**
 * The highest value a pull of this pack can have: the top of its rarest tier's range. Collector Crypt states an open top as a round
 * ceiling plus one ($2,501 for a $25 partner pack, 100 times the price); the Player reads the round figure.
 */
export const topPull = (pack: Pack) => {
  const top = Math.max(0, ...pack.tiers.map((t) => t.to));
  return top % 100 === 1 ? top - 1 : top;
};

/**
 * A pack's facts line, the same on the main page and on the pack's own page: what a common pull is worth and how high a pull
 * can go, the two figures that differ between packs. The odds are behind the (i), which never wraps away from the last words.
 */
export function PackFacts({ pack }: { pack: Pack }) {
  const { from, to } = commonRange(pack);
  return (
    <p className="pack-facts">
      <span className="facts-long">A common pull is worth </span>
      <span className="facts-short">Common pull </span>
      {formatRange(from, to)}
      <span aria-hidden="true"> · </span>
      <span className="nowrap">
        <span className="facts-long">Top pull up to </span>
        <span className="facts-short">Top pull </span>
        {formatPrice(topPull(pack))}
        <CoreNote pack={pack} />
      </span>
    </p>
  );
}
