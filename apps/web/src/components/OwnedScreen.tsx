"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { windowLeft } from "@/lib/cardData";
import { displayName, titleSize } from "@/lib/cardName";
import { type LimitsRead, readLimits } from "@/lib/chain";
import { NETWORK } from "@/lib/config";
import type { Reveal } from "@/lib/flow";
import { formatUsdc, maxDraw } from "@/lib/money";
import { valueBar, windowFraction } from "@/lib/ownedBars";
import { pullStanding } from "@/lib/packPercentile";
import type { Pack } from "@/lib/packs";
import { CARDS } from "@/lib/routes";
import type { CardDetails } from "@/server/cardData";
import { GlowSlab } from "./GlowSlab";
import { Meter } from "./Meter";
import { PinnedBar } from "./PinnedBar";

const TIER_NAMES: Record<string, string> = {
  common: "Common",
  uncommon: "Uncommon",
  rare: "Rare",
  epic: "Epic",
};
/** How long a Buyback Window is: 30 days on devnet, 72 hours on mainnet. */
const WINDOW_MS = (NETWORK === "mainnet" ? 72 * 3600 : 30 * 86_400) * 1000;
const dollars = (n: number) => `$${n.toLocaleString("en-US", { maximumFractionDigits: 0 })}`;

type Props = {
  reveal: Reveal;
  /** The pack the Card was ripped from, when this browser knows it. */
  pack?: Pack;
  selling?: boolean;
  error?: string;
  canAct: boolean;
  onSell: () => void;
  onBorrow?: () => void;
  note?: string;
};

/** A Card she owns: slab, what it is, where the pull sits, what it is worth and can borrow, the window; Borrow and Sell pinned. */
export function OwnedScreen({ reveal, pack, selling, error, canAct, onSell, onBorrow, note }: Props) {
  const [details, setDetails] = useState<CardDetails>();
  const [limits, setLimits] = useState<LimitsRead>();
  const [now] = useState(() => new Date());
  useEffect(() => {
    readLimits().then(setLimits);
    fetch(`/api/cards/${reveal.card.address}/data`)
      .then((r) => (r.ok ? (r.json() as Promise<CardDetails>) : undefined))
      .then(setDetails)
      .catch(() => undefined);
  }, [reveal.card.address]);

  const name = displayName(reveal.card.name, details?.fullName);
  const fact = (label: string) => details?.facts.find((f) => f.label === label);
  const set = fact("Set")?.value;
  const year = fact("Year")?.value;
  const grade = fact("Grade");
  const cert = fact("Cert number");
  const insured = details?.insuredValue ?? reveal.card.insuredValue;
  const buyback = Number(reveal.buyback) / 1e6;
  const borrowUpTo = limits
    ? Number(maxDraw(reveal.buyback, limits.limits.maxDrawBps, limits.limits.maxLoan)) / 1e6
    : undefined;
  const standing = pack && insured !== undefined ? pullStanding(pack, insured) : undefined;
  const bar =
    insured !== undefined && borrowUpTo !== undefined
      ? valueBar({ insured, buyback, borrowUpTo })
      : undefined;
  const left = windowLeft(reveal.buybackEndsAt, now);
  const used = windowFraction(reveal.buybackEndsAt, now, WINDOW_MS);
  const pop = details?.population;
  const price = formatUsdc(reveal.buyback);

  return (
    <div className="card-page">
      <div className="card-page-grid">
        <div className="card-page-slab">
          <Link href={CARDS} className="back-arrow" aria-label="Back to Your Cards">
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" aria-hidden="true">
              <path d="M15 5l-7 7 7 7" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" />
            </svg>
          </Link>
          <GlowSlab url={reveal.card.imageUrl} name={name} />
        </div>

        <div className="card-page-body">
          <div>
            <h1 className={`card-title title-${titleSize(name)}`} title={name}>
              {name}
            </h1>
            {set ? (
              <p className="muted card-set">
                {set}
                {year ? `, ${year}` : ""}
              </p>
            ) : null}
          </div>

          {grade || cert ? (
            <div className="line-row ruled">
              <span className="line-label">{grade?.value ?? "Grade"}</span>
              {cert ? (
                <span className="line-value">
                  {cert.href ? (
                    <a href={cert.href} target="_blank" rel="noreferrer">
                      Cert {cert.value}
                    </a>
                  ) : (
                    `Cert ${cert.value}`
                  )}
                </span>
              ) : null}
            </div>
          ) : null}
          {insured !== undefined ? (
            <div className="line-row ruled">
              <span className="line-label">Insured value</span>
              <span className="line-value">
                {dollars(insured)} <span className="muted source">Collector Crypt</span>
              </span>
            </div>
          ) : null}

          {standing && pack ? (
            <section className="fact-block ruled pad">
              <h2 className="block-title">Where this pull sits in the pack</h2>
              <ul className="tier-bars">
                {[...pack.tiers]
                  .sort((a, b) => a.from - b.from)
                  .map((t) => (
                    <li key={t.key} className={t.key === standing.tier ? "tier-bar here" : "tier-bar"}>
                      <span className="tier-bar-name">{TIER_NAMES[t.key] ?? t.key}</span>
                      <span className="tier-bar-track" aria-hidden="true">
                        <span style={{ width: `${Math.max(t.odds * 100, 2)}%` }} />
                      </span>
                      <span className="tier-bar-pct">{Math.round(t.odds * 100)}%</span>
                    </li>
                  ))}
              </ul>
              <p className="standing">
                {standing.betterThanPct > 0
                  ? `A better pull than ${standing.betterThanPct}% of this pack's pulls`
                  : "The most common kind of pull in this pack"}
                {" · "}
                {standing.timesPackPrice.toFixed(1)}x the pack price
              </p>
              <p className="muted source">
                From the pack's published odds and tier value ranges. {TIER_NAMES[standing.tier]} pulls come
                up {standing.tierPct}% of the time.
              </p>
            </section>
          ) : null}

          {bar && insured !== undefined && borrowUpTo !== undefined ? (
            <section className="fact-block ruled pad">
              <div className="value-bar" aria-hidden="true">
                <span className="vb-insured" style={{ width: "100%" }} />
                <span className="vb-buyback" style={{ width: `${bar.buyback * 100}%` }} />
                <span className="vb-borrow" style={{ width: `${bar.borrow * 100}%` }} />
              </div>
              <dl className="value-labels">
                <div>
                  <dt>Borrow up to</dt>
                  <dd>{formatUsdc(BigInt(Math.round(borrowUpTo * 1e6)))}</dd>
                </div>
                <div>
                  <dt>Buyback Price</dt>
                  <dd>{price}</dd>
                </div>
                <div>
                  <dt>Insured value</dt>
                  <dd>{dollars(insured)}</dd>
                </div>
              </dl>
            </section>
          ) : null}

          {pop ? (
            <section className="fact-block ruled pad">
              <p className="owed-line">
                <strong>{pop.atGrade.toLocaleString("en-US")}</strong> of {pop.total.toLocaleString("en-US")}{" "}
                graded at this grade
                {pop.updated ? (
                  <span className="muted source">
                    {" "}
                    · Gemrate, as of{" "}
                    {new Date(pop.updated).toLocaleDateString("en-GB", {
                      day: "numeric",
                      month: "short",
                      timeZone: "UTC",
                    })}
                  </span>
                ) : null}
              </p>
              <Meter fraction={pop.atGrade / pop.total} />
            </section>
          ) : null}

          {left ? (
            <section className="fact-block ruled pad">
              <div className="line-row bare">
                <span className="line-label">Buyback Window</span>
                <span className="b-chip">{left}</span>
              </div>
              <Meter fraction={used ?? 0} />
            </section>
          ) : null}

          {details?.askPrice !== undefined ? (
            <section className="fact-block ruled pad">
              <p className="owed-line">
                Listed at <strong>{dollars(details.askPrice)}</strong>{" "}
                <span className="muted source">asking price, Collector Crypt marketplace</span>
              </p>
            </section>
          ) : null}

          {note ? <p className="muted">{note}</p> : null}
        </div>
      </div>

      <PinnedBar className="action-bar">
        {error ? (
          <p className="error" role="alert">
            {error}
          </p>
        ) : null}
        <button
          type="button"
          className="btn primary two-line"
          disabled={selling || !canAct || (!onBorrow && Boolean(note))}
          onClick={onBorrow}
        >
          Borrow and trade
          <span className="sub">
            {borrowUpTo !== undefined
              ? `Borrow up to ${formatUsdc(BigInt(Math.round(borrowUpTo * 1e6)))}`
              : " "}
          </span>
        </button>
        <button type="button" className="link-btn" disabled={selling || !canAct} onClick={onSell}>
          {selling ? "Selling" : `Sell for ${price}`}
        </button>
      </PinnedBar>
    </div>
  );
}
