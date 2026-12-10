"use client";

import { largestDraw } from "@kasor/sdk";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { borrowInfo, buybackInfo, shareFigures } from "@/lib/buybackShare";
import { windowLeft } from "@/lib/cardData";
import { displayName, titleSize } from "@/lib/cardName";
import { WINDOW_SECS } from "@/lib/config";
import { cardDataRead } from "@/lib/data/cards";
import { loanLimitsRead } from "@/lib/data/limits";
import type { Reveal } from "@/lib/flow";
import { formatUsdc } from "@/lib/money";
import { valueBar } from "@/lib/ownedBars";
import { formatRange, type Pack } from "@/lib/packs";
import { pullTier } from "@/lib/pullTier";
import { TIERS, tierStyle } from "@/lib/rarity";
import type { Receipt } from "@/lib/receipts";
import { Button } from "./Button";
import { CardStage } from "./CardStage";
import { CardZoom } from "./CardZoom";
import { Countdown } from "./Countdown";
import { ExplorerLink } from "./ExplorerLink";
import { GlowSlab } from "./GlowSlab";
import { Info } from "./Info";
import { Pill } from "./Pill";
import { PinnedBar } from "./PinnedBar";
import { Tile } from "./Tile";

const dollars = (n: number) => `$${n.toLocaleString("en-US", { maximumFractionDigits: 0 })}`;

type Props = {
  reveal: Reveal;
  receipt?: Receipt;
  pack?: Pack;
  selling?: boolean;
  error?: string;
  canAct: boolean;
  onSell: () => void;
  onKeep?: () => void;
  justRipped?: boolean;
  onBorrow?: () => void;
  borrowRefusal?: string;
  /** False where no kind of trade is offered to this visitor: the trade button is left out and `borrowRefusal` says why. */
  tradeOffered?: boolean;
  bets?: React.ReactNode;
};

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
  tradeOffered = true,
  bets,
}: Props) {
  const details = useQuery(cardDataRead(reveal.card.address)).data ?? undefined;
  const terms = useQuery(loanLimitsRead());
  const limits = terms.data;
  const limitsFailed = terms.isError && !limits;
  const [now] = useState(() => new Date());

  const name = displayName(reveal.card.name, details?.fullName);
  const fact = (label: string) => details?.facts.find((f) => f.label === label);
  const set = fact("Set")?.value;
  const year = fact("Year")?.value;
  const grade = fact("Grade");
  const cert = fact("Cert number");
  const insured = details?.insuredValue ?? reveal.card.insuredValue;
  const buyback = Number(reveal.buyback) / 1e6;
  const largest =
    limits && borrowRefusal === undefined
      ? largestDraw({ price: reveal.buyback, limits: limits.limits })
      : undefined;
  const borrowUpTo = largest ? Number(largest.max) / 1e6 : undefined;
  const keepOffered = justRipped === true && onKeep !== undefined;
  const [kept, setKept] = useState(false);
  const keep = () => {
    setKept(true);
    setTimeout(() => onKeep?.(), 700);
  };
  const tier = pack && insured !== undefined ? pullTier(pack, insured) : undefined;
  const _bar =
    insured !== undefined && borrowUpTo !== undefined
      ? valueBar({ insured, buyback, borrowUpTo })
      : undefined;
  const left = windowLeft(reveal.buybackEndsAt, now);
  const pop = details?.population;
  const figures = shareFigures({ buyback: reveal.buyback, insured });
  const price = formatUsdc(reveal.buyback);
  const priceInfo = buybackInfo({ buyback: reveal.buyback, insured, packPct: pack?.buybackPct });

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
              info={priceInfo ? <Info label="the Buyback Price">{priceInfo}</Info> : undefined}
            />
            <Tile
              label="Borrow up to"
              value={borrowUpTo === undefined ? "\u2014" : formatUsdc(BigInt(Math.round(borrowUpTo * 1e6)))}
              loading={limits === undefined && !limitsFailed && borrowRefusal === undefined}
              info={
                largest && limits ? (
                  <Info label="the borrow limit">
                    {borrowInfo({
                      maxDrawBps: limits.limits.maxDrawBps,
                      maxLoan: limits.limits.maxLoan,
                      binding: largest.binding,
                    })}
                  </Info>
                ) : undefined
              }
              wide
            />
          </div>

          {tier && pack ? (
            <section className="owned-section">
              <h2 className="block-title">Where this pull sits in its pack</h2>
              <div className="tier-tiles">
                {[...pack.tiers]
                  .sort((a, b) => a.from - b.from)
                  .map((t) => (
                    <div
                      key={t.key}
                      className={t.key === tier ? "tier-tile here" : "tier-tile"}
                      style={tierStyle(t.key)}
                    >
                      <span className="tier-tile-top">
                        <span className="tier-tile-name">{TIERS[t.key].name}</span>
                        <Pill>{Math.round(t.odds * 100)}%</Pill>
                        {t.key === tier ? (
                          <span className="tier-check" role="img" aria-label="This Card">
                            {"\u2713"}
                          </span>
                        ) : null}
                      </span>
                      <span className="muted">{formatRange(t.from, t.to)}</span>
                    </div>
                  ))}
              </div>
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
            {tradeOffered ? (
              <Button
                variant="primary"
                className="two-line"
                sweep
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
            ) : null}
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
