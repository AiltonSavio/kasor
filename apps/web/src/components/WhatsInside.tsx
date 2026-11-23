import { formatOdds, formatRange, type Pack } from "@/lib/packs";

const TIER_NAMES = { common: "Common", uncommon: "Uncommon", rare: "Rare", epic: "Epic" } as const;

/** What's inside: one line, then the four tiers with their odds and the value range of a card in each. */
export function WhatsInside({ pack }: { pack: Pack }) {
  return (
    <section className="inside" aria-labelledby="inside-title">
      <h2 id="inside-title" className="inside-title">
        What's inside
      </h2>
      <p className="muted inside-line">One card per pack, worth its insured value at Collector Crypt.</p>
      <ul className="tiers">
        {pack.tiers.map((tier) => (
          <li key={tier.key} className="tier">
            <span className="tier-name">{TIER_NAMES[tier.key]}</span>
            <span className="tier-odds">{formatOdds(tier.odds)}</span>
            <span className="tier-range">{formatRange(tier.from, tier.to)}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}
