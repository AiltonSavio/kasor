import { formatOdds, formatRange, type Pack } from "@/lib/packs";

const TIER_NAMES = { common: "Common", uncommon: "Uncommon", rare: "Rare", epic: "Epic" } as const;

/** What's inside: one line, then the four tiers with their odds and the value range of a card in each. */
export function WhatsInside({ pack }: { pack: Pack }) {
  return (
    <div className="inside">
      <p className="muted inside-line">One card per pack, worth its insured value at Collector Crypt.</p>
      <ul className="odds-tiles">
        {pack.tiers.map((tier) => (
          <li key={tier.key} className="odds-tile">
            <span className="odds-name">{TIER_NAMES[tier.key]}</span>
            <span className="odds-pct">{formatOdds(tier.odds)}</span>
            <span className="odds-range">{formatRange(tier.from, tier.to)}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}
