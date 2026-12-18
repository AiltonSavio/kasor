import { formatPrice, type Pack } from "@/lib/packs";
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
 * The line under a Pack's name: the most a pull can be worth and, on a page whose rip ends at the Card's sale (`sellBack`), that the
 * Card sells back. It states no sale amount: the Buyback Price is set per Card and changes.
 */
export function PackFacts({ pack, sellBack }: { pack: Pack; sellBack?: boolean }) {
  return (
    <p className="pack-facts">
      <span className="nowrap">
        Top pull up to {formatPrice(topPull(pack))}
        <CoreNote pack={pack} />
      </span>
      {sellBack && pack.buybackPct > 0 ? (
        <>
          {" "}
          <span className="facts-dot" aria-hidden="true">
            {"· "}
          </span>
          <span className="nowrap facts-sale">Sell any Card back instantly</span>
        </>
      ) : null}
    </p>
  );
}
