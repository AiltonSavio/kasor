import { formatOdds, formatPrice, formatRange, otherFranchises, type Pack } from "@/lib/packs";

import { TIERS, tierStyle } from "@/lib/rarity";
import { Info } from "./Info";
import { InfoTail } from "./InfoTail";

export function WhatsInside({ pack, detail }: { pack: Pack; detail?: boolean }) {
  return (
    <div className="inside">
      <p className="muted inside-line">
        {detail ? (
          <>
            {formatPrice(pack.price)} buys one card. Ranges show insured value.{" "}
            {pack.buybackPct > 0
              ? `Collector Crypt’s Buyback Price is ${pack.buybackPct}% of its insured value.`
              : "Buyback Price unavailable."}
          </>
        ) : (
          <InfoTail text="Odds and value">
            <Info label="odds and value">One card per pack, worth its insured value at Collector Crypt.</Info>
          </InfoTail>
        )}
      </p>
      <ul className="odds-tiles">
        {pack.tiers.map((tier) => (
          <li key={tier.key} className="odds-tile" style={tierStyle(tier.key)}>
            <span className="odds-name">{TIERS[tier.key].name}</span>
            <span className="odds-pct">{formatOdds(tier.odds)}</span>
            <span className="odds-range">{formatRange(tier.from, tier.to)}</span>
            {detail ? (
              <span className="muted odds-stock">
                {tier.stock == null ? "Stock unknown" : `${tier.stock.toLocaleString("en-US")} in stock`}
              </span>
            ) : null}
          </li>
        ))}
      </ul>
      {otherFranchises(pack).map((line) => (
        <p key={line} className="muted inside-line">
          {line}.
        </p>
      ))}
    </div>
  );
}
