"use client";

import { useEffect, useState } from "react";
import { buybackShare, shareFigures } from "@/lib/buybackShare";
import { windowLeft } from "@/lib/cardData";
import { fetchCardData } from "@/lib/cardDataClient";
import { displayName, titleSize } from "@/lib/cardName";
import { type LimitsRead, readLimits } from "@/lib/chain";
import { WINDOW_SECS } from "@/lib/config";
import type { Reveal } from "@/lib/flow";
import { formatUsdc, maxDraw } from "@/lib/money";
import { valueBar } from "@/lib/ownedBars";
import { pullStanding } from "@/lib/packPercentile";
import { formatRange, type Pack } from "@/lib/packs";
import { TIERS, tierStyle } from "@/lib/rarity";
import type { Receipt } from "@/lib/receipts";
import type { CardDetails } from "@/server/cardData";
import { Button } from "./Button";
import { CardStage } from "./CardStage";
import { CardZoom } from "./CardZoom";
import { Countdown } from "./Countdown";
import { ExplorerLink } from "./ExplorerLink";
import { GlowSlab } from "./GlowSlab";
import { Info } from "./Info";
import { InfoTail } from "./InfoTail";
import { Pill } from "./Pill";
import { PinnedBar } from "./PinnedBar";
import { Tile } from "./Tile";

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
  borrowRefusal?: string;
  /** The bets placed with this Card on Loans that are now closed. */
  bets?: React.ReactNode;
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
  borrowRefusal,
  bets,
}: Props) {
  const [details, setDetails] = useState<CardDetails>();
  const [limits, setLimits] = useState<LimitsRead>();
  const [now] = useState(() => new Date());
  useEffect(() => {
    readLimits().then(setLimits, () => undefined);
    void fetchCardData(reveal.card.address).then(setDetails);
  }, [reveal.card.address]);

  const name = displayName(reveal.card.name, details?.fullName);
  const fact = (label: string) => details?.facts.find((f) => f.label === label);
  const set = fact("Set")?.value;
  const year = fact("Year")?.value;
  const grade = fact("Grade");
  const cert = fact("Cert number");
  const insured = details?.insuredValue ?? reveal.card.insuredValue;
  const buyback = Number(reveal.buyback) / 1e6;
  const borrowUpTo =
    limits && borrowRefusal === undefined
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
  const pop = details?.population;
  const figures = shareFigures({ buyback: reveal.buyback, insured });
  const price = formatUsdc(reveal.buyback);
  const share = buybackShare({ buyback: reveal.buyback, insured, packPct: pack?.buybackPct });

  return (
    <div className="card-page">
      <div className="card-page-grid">
        <CardStage>
          <CardZoom card={reveal.card.address} url={reveal.card.imageUrl} name={name}>
            <GlowSlab card={reveal.card.address} url={reveal.card.imageUrl} name={name} ring />
          </CardZoom>
        </CardStage>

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
                value={figures.insured ?? dollars(insured)}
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
              value={figures.buyback}
              info={share ? <Info label="the Buyback Price">{share.info}</Info> : undefined}
              below={share ? <span className="stat-share">{share.text}</span> : undefined}
            />
            {borrowUpTo !== undefined ? (
              <Tile label="Borrow up to" value={formatUsdc(BigInt(Math.round(borrowUpTo * 1e6)))} wide />
            ) : null}
          </div>

          {standing && pack ? (
            <section className="owned-section">
              <h2 className="block-title">
                <InfoTail text="Where this pull sits in its pack">
                  <Info label="where this pull sits">
                    From the pack's published odds and tier value ranges.
                  </Info>
                </InfoTail>
              </h2>
              <div className="tier-tiles">
                {[...pack.tiers]
                  .sort((a, b) => a.from - b.from)
                  .map((t) => (
                    <div
                      key={t.key}
                      className={t.key === standing.tier ? "tier-tile here" : "tier-tile"}
                      style={tierStyle(t.key)}
                    >
                      <span className="tier-tile-top">
                        <span className="tier-tile-name">{TIERS[t.key].name}</span>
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
              <Countdown
                kind="window"
                endsAt={Math.floor((reveal.buybackEndsAt?.getTime() ?? 0) / 1000)}
                startsAt={Math.floor((reveal.buybackEndsAt?.getTime() ?? 0) / 1000) - WINDOW_SECS}
                size="large"
              />
            </div>
          ) : null}

          {details?.askPrice !== undefined ? (
            <Tile wide label="Listed on Collector Crypt's marketplace" value={dollars(details.askPrice)} />
          ) : null}

          {borrowRefusal ? <p className="muted">{borrowRefusal}</p> : null}
          {bets}
          <PinnedBar className="action-bar">
            {error ? (
              <p className="error" role="alert">
                {error}
              </p>
            ) : null}
            <Button
              variant="primary"
              className="two-line"
              disabled={selling || !canAct || borrowRefusal !== undefined}
              onClick={onBorrow}
            >
              Borrow and trade
              <span className="sub">
                {borrowUpTo !== undefined
                  ? `Borrow up to ${formatUsdc(BigInt(Math.round(borrowUpTo * 1e6)))}`
                  : " "}
              </span>
            </Button>
            <div className={keepOffered ? "owned-quiet-row two" : "owned-quiet-row"}>
              {keepOffered ? (
                <Button size="compact" disabled={selling || kept} onClick={keep}>
                  {kept ? "Kept" : "Keep"}
                </Button>
              ) : null}
              <Button size="compact" disabled={selling || !canAct || kept} onClick={onSell} pending={selling}>
                {selling ? "Selling your Card" : `Sell for ${price}`}
              </Button>
            </div>
          </PinnedBar>
        </div>
      </div>
    </div>
  );
}
