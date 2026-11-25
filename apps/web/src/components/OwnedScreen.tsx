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
import { formatRange, type Pack } from "@/lib/packs";
import type { Receipt } from "@/lib/receipts";
import { CARDS } from "@/lib/routes";
import type { CardDetails } from "@/server/cardData";
import { ExplorerLink } from "./ExplorerLink";
import { GlowSlab } from "./GlowSlab";
import { Info } from "./Info";
import { Meter } from "./Meter";
import { Pending } from "./Pending";
import { Pill } from "./Pill";
import { PinnedBar } from "./PinnedBar";
import { Tile } from "./Tile";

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
  /** The purchase's transaction, when this browser kept it. */
  receipt?: Receipt;
  /** The pack the Card was ripped from, when this browser knows it. */
  pack?: Pack;
  selling?: boolean;
  error?: string;
  canAct: boolean;
  onSell: () => void;
  /** Keep: the Card stays the Player's and nothing is sent. Offered right after a rip, with Sell and Borrow and trade. */
  onKeep?: () => void;
  /** This Card was just ripped: the Reveal's three choices. A Card opened later is not. */
  justRipped?: boolean;
  onBorrow?: () => void;
  note?: string;
};

/** A Card she owns: slab, what it is, where the pull sits, what it is worth and can borrow, the window; Borrow and Sell pinned. */
export function OwnedScreen({
  reveal,
  receipt,
  pack,
  selling,
  error,
  canAct,
  onSell,
  onKeep,
  justRipped,
  onBorrow,
  note,
}: Props) {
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
  // Right after a rip the Reveal offers three choices: Keep, Sell, Borrow and trade. Keep sends nothing: it says the Card is
  // theirs and goes to Your Cards. A Card opened later has its two actions only.
  const keepOffered = justRipped === true && onKeep !== undefined;
  const [kept, setKept] = useState(false);
  const keep = () => {
    setKept(true);
    setTimeout(() => onKeep?.(), 700);
  };
  const standing = pack && insured !== undefined ? pullStanding(pack, insured) : undefined;
  const _bar =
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
          <GlowSlab url={reveal.card.imageUrl} name={name} ring />
        </div>

        <div className="card-page-body owned-body">
          <div className="owned-head">
            <h1 className={`card-title title-${titleSize(name)}`} title={name}>
              {name}
            </h1>
            {set ? (
              <p className="muted card-set">
                {set}
                {year ? `, ${year}` : ""}
              </p>
            ) : null}
            {grade ? <p className="owned-grade">{grade.value}</p> : null}
            {cert ? (
              <p className="owned-cert">
                {cert.href ? (
                  <a href={cert.href} target="_blank" rel="noreferrer">
                    Cert {cert.value}
                  </a>
                ) : (
                  `Cert ${cert.value}`
                )}
              </p>
            ) : null}
          </div>

          <div className="stat-row">
            {insured !== undefined ? (
              <Tile
                label="Insured value"
                value={dollars(insured)}
                info={
                  <ExplorerLink
                    signature={receipt?.signature}
                    network={receipt?.network ?? "devnet"}
                    what="purchase"
                  />
                }
              />
            ) : null}
            <Tile
              label="Buyback Price"
              value={
                <>
                  {price}
                  {pack ? <span className="stat-sub"> · {pack.buybackPct}%</span> : null}
                </>
              }
            />
            {borrowUpTo !== undefined ? (
              <Tile label="Borrow up to" value={formatUsdc(BigInt(Math.round(borrowUpTo * 1e6)))} wide />
            ) : null}
          </div>

          {standing && pack ? (
            <section className="owned-section">
              <h2 className="block-title">
                Where this pull sits in its pack
                <Info label="where this pull sits">
                  From the pack's published odds and tier value ranges.
                </Info>
              </h2>
              <div className="tier-tiles">
                {[...pack.tiers]
                  .sort((a, b) => a.from - b.from)
                  .map((t) => (
                    <div key={t.key} className={t.key === standing.tier ? "tier-tile here" : "tier-tile"}>
                      <span className="tier-tile-top">
                        <span className="tier-tile-name">{TIER_NAMES[t.key] ?? t.key}</span>
                        <Pill>{Math.round(t.odds * 100)}%</Pill>
                        {t.key === standing.tier ? (
                          <span className="tier-check" role="img" aria-label="This Card">
                            {"\u2713"}
                          </span>
                        ) : null}
                      </span>
                      <span className="muted">{formatRange(t.from, t.to)}</span>
                    </div>
                  ))}
              </div>
              <p className="standing">
                {standing.betterThanPct > 0
                  ? `A better pull than ${standing.betterThanPct}% of this pack's pulls`
                  : "The most common kind of pull in this pack"}
                {" · "}
                {standing.timesPackPrice.toFixed(1)}x the pack price
              </p>
            </section>
          ) : null}

          {pop ? (
            <Tile
              wide
              label="PSA population"
              value={`${pop.atGrade.toLocaleString("en-US")} of ${pop.total.toLocaleString("en-US")}`}
            />
          ) : null}

          {left ? (
            <div className="stat-tile wide window-tile">
              <span className="stat-label">Buyback Window</span>
              <span className="stat-chip">{left}</span>
              <Meter fraction={used ?? 0} />
            </div>
          ) : null}

          {details?.askPrice !== undefined ? (
            <Tile wide label="Listed on Collector Crypt's marketplace" value={dollars(details.askPrice)} />
          ) : null}

          {note ? <p className="muted">{note}</p> : null}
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
            <div className={keepOffered ? "owned-quiet-row two" : "owned-quiet-row"}>
              {keepOffered ? (
                <button type="button" className="btn-quiet" disabled={selling || kept} onClick={keep}>
                  {kept ? "Kept" : "Keep"}
                </button>
              ) : null}
              <button
                type="button"
                className="btn-quiet"
                disabled={selling || !canAct || kept}
                onClick={onSell}
              >
                {selling ? <Pending>Selling your Card</Pending> : `Sell for ${price}`}
              </button>
            </div>
          </PinnedBar>
        </div>
      </div>
    </div>
  );
}
