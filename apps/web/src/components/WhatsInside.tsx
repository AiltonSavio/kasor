import { averageWorth, formatOdds, formatRange, otherFranchises, type Pack } from "@/lib/packs";

import { TIERS, tierStyle } from "@/lib/rarity";
import { Info } from "./Info";
import { InfoTail } from "./InfoTail";
import { topPull } from "./PackFacts";
import "./odds.css";

export function WhatsInside({
  pack,
  title,
  detail,
  children,
}: {
  pack: Pack;
  /** Which Pack the odds are of, beside their title, where the screen shows several. */
  title?: React.ReactNode;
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
      <div className="odds-panel">
        <div className="odds-head">
          <p className="inside-line">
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
          {title}
        </div>
        <div className="odds-bar" aria-hidden="true">
          {pack.tiers.map((tier) => (
            <i
              key={tier.key}
              style={{ ...tierStyle(tier.key), "--share": tier.odds } as React.CSSProperties}
            />
          ))}
        </div>
        <ul className="odds-tiles">
          {pack.tiers.map((tier) => (
            <li key={tier.key} className="odds-tile" style={tierStyle(tier.key)}>
              <span className="odds-name">{TIERS[tier.key].name}</span>
              <span className="odds-value">
                {formatRange(tier.from, tier.to === highest ? top : tier.to)}
              </span>
              <span className="odds-share">
                {formatOdds(tier.odds)}
                <span className="visually-hidden"> of Packs</span>
              </span>
            </li>
          ))}
        </ul>
        {detail && averageWorth(pack) ? (
          <p className="muted inside-line">A pull is {averageWorth(pack)}.</p>
        ) : null}
      </div>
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
