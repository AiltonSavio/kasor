import { formatOdds, formatRange, type Pack } from "@/lib/packs";
import { TIERS, tierStyle } from "@/lib/rarity";

/** What's inside: the four tiers with their odds and the value range of a card in each, from Collector Crypt. */
export function PackDetails({ pack }: { pack: Pack }) {
  return (
    <div>
      <p className="muted">
        Every pack holds one collectible card. Its value is the insured value Collector Crypt records.
      </p>
      <ul className="tiers">
        {pack.tiers.map((tier) => (
          <li key={tier.key} className="tile tier" style={tierStyle(tier.key)}>
            <span className="tier-name">{TIERS[tier.key].name}</span>
            <span className="tier-odds">{formatOdds(tier.odds)}</span>
            <span className="tier-range">{formatRange(tier.from, tier.to)}</span>
          </li>
        ))}
      </ul>
      <p className="muted">
        Collector Crypt buys a card back for {pack.buybackPct}% of its value, for 30 days on devnet and 72
        hours on mainnet.
      </p>
    </div>
  );
}
