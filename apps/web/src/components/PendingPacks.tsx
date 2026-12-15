"use client";

import Link from "next/link";
import { NETWORK } from "@/lib/config";
import type { PurchaseView } from "@/lib/purchaseView";
import { purchaseNotice, serverCards } from "@/lib/purchaseWords";
import { cardPath } from "@/lib/routes";
import { ExplorerLink } from "./ExplorerLink";
import { GlowSlab } from "./GlowSlab";
import { Pill } from "./Pill";
import { YoursBanner } from "./YoursBanner";

export function PendingPacks({
  purchases,
  shown,
  now,
  covered = () => false,
}: {
  purchases: readonly PurchaseView[];
  shown: ReadonlySet<string>;
  now: number;
  /** A Purchase whose token checkout already shows its banner. */
  covered?: (p: PurchaseView) => boolean;
}) {
  const notices = purchases.flatMap((p) => {
    const notice = !covered(p) && purchaseNotice(p, now);
    return notice ? [{ id: p.id, ...notice }] : [];
  });
  const cards = serverCards(purchases, shown);
  if (notices.length === 0 && cards.length === 0) return null;
  return (
    <>
      {notices.length > 0 ? (
        <div className="yours-banners" aria-live="polite">
          {notices.map((n) => (
            <YoursBanner key={n.id}>
              {n.text}{" "}
              <ExplorerLink
                signature={n.signature}
                network={NETWORK === "mainnet" ? "mainnet" : "devnet"}
                what="payment"
              />
            </YoursBanner>
          ))}
        </div>
      ) : null}
      {cards.length > 0 ? (
        <section className="yours-section" aria-labelledby="sec-packs">
          <h2 id="sec-packs" className="yours-heading">
            From your packs<span className="yours-count">{cards.length}</span>
          </h2>
          <ul className="yours-card stagger">
            {cards.map((c) => (
              <li key={c.address} className="yours-row">
                <GlowSlab card={c.address} url={c.imageUrl} name={c.name} className="yours-thumb" />
                <span className="yours-text">
                  <Link className="yours-name yours-stretch" href={cardPath(c.address)} title={c.name}>
                    {c.name}
                  </Link>
                  <span className="muted yours-sub">
                    {c.final ? "From your pack" : "Arriving from your pack"}
                  </span>
                </span>
                <span className="yours-tag">
                  <Pill>New</Pill>
                </span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </>
  );
}
