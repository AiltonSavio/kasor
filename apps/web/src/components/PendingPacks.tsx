"use client";

import Link from "next/link";
import { NETWORK } from "@/lib/config";
import type { PurchaseView } from "@/lib/purchaseView";
import { purchaseNotice, serverCards } from "@/lib/purchaseWords";
import { cardPath } from "@/lib/routes";
import { ExplorerLink } from "./ExplorerLink";
import { GlowSlab } from "./GlowSlab";
import { Pill } from "./Pill";

/**
 * What the server knows about this wallet's paid packs that the rest of Your Cards does not show yet: the pack still
 * opening, with its one sentence, and each Card the server delivered that has no row of its own on the screen (the
 * chain index or the price has not caught up). A row here goes away when a normal row for that Card renders.
 */
export function PendingPacks({
  purchases,
  shown,
  now,
}: {
  purchases: readonly PurchaseView[];
  /** Cards the screen already shows a row for, or knows were sold. */
  shown: ReadonlySet<string>;
  now: number;
}) {
  const notices = purchases.flatMap((p) => {
    const notice = purchaseNotice(p, now);
    return notice ? [{ id: p.id, ...notice }] : [];
  });
  const cards = serverCards(purchases, shown);
  if (notices.length === 0 && cards.length === 0) return null;
  return (
    <section className="yours-section" aria-labelledby="sec-packs">
      <h2 id="sec-packs" className="yours-heading">
        From your packs<span className="yours-count">{notices.length + cards.length}</span>
      </h2>
      {notices.map((n) => (
        <p key={n.id} className="muted" aria-live="polite">
          {n.text}{" "}
          <ExplorerLink
            signature={n.signature}
            network={NETWORK === "mainnet" ? "mainnet" : "devnet"}
            what="payment"
          />
        </p>
      ))}
      {cards.length > 0 ? (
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
      ) : null}
    </section>
  );
}
