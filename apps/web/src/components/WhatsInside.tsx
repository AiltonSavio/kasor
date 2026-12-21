import { averageWorth, formatOdds, formatRange, otherFranchises, type Pack } from "@/lib/packs";

import { TIERS, tierStyle } from "@/lib/rarity";
import { Info } from "./Info";
import { InfoTail } from "./InfoTail";
import { topPull } from "./PackFacts";

export function WhatsInside({
  pack,
  detail,
  children,
}: {
  pack: Pack;
  detail?: boolean;
  children?: React.ReactNode;
}) {
  const others = otherFranchises(pack);
  // The rarest tier ends at the Pack's top pull, in the round figure the facts line states.
  const highest = Math.max(...pack.tiers.map((t) => t.to));
  const top = topPull(pack);
  return (
    <div className="inside">
      {children}
      <p className="muted inside-line">
        <InfoTail text="Odds and value">
          <Info label="odds and value">
            {detail ? (
              <>
                One card per pack. The ranges show insured value.{" "}
                {pack.buybackPct > 0
                  ? `The vault’s Buyback Price is ${pack.buybackPct}% of its insured value.`
                  : "Buyback Price unavailable."}
              </>
            ) : (
              "One card per pack, worth its insured value at the vault."
            )}
          </Info>
        </InfoTail>
      </p>
      <ul className="odds-tiles">
        {pack.tiers.map((tier) => (
          <li key={tier.key} className="odds-tile" style={tierStyle(tier.key)}>
            <span className="odds-name">{TIERS[tier.key].name}</span>
            <span className="odds-value">{formatRange(tier.from, tier.to === highest ? top : tier.to)}</span>
            <span className="odds-share">{formatOdds(tier.odds)} of Packs</span>
          </li>
        ))}
      </ul>
      {detail && averageWorth(pack) ? (
        <p className="muted inside-line">A pull is {averageWorth(pack)}.</p>
      ) : null}
      {others.length > 0 ? (
        <p className="muted inside-line pack-mix">
          {others.map((line) => (
            <span key={line}>{line}.</span>
          ))}
        </p>
      ) : null}
    </div>
  );
}
