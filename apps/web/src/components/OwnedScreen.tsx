"use client";

import { largestDraw } from "@kasor/sdk";
import { useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { borrowInfo, buybackInfo, shareFigures } from "@/lib/buybackShare";

import { displayName, titleSize } from "@/lib/cardName";
import { WINDOW_SECS } from "@/lib/config";
import { cardDataRead } from "@/lib/data/cards";
import { loanLimitsRead } from "@/lib/data/limits";
import type { Reveal } from "@/lib/flow";
import { formatUsdc } from "@/lib/money";

import { formatRange, type Pack } from "@/lib/packs";
import { pullTier } from "@/lib/pullTier";
import { TIERS, tierOf, tierStyle } from "@/lib/rarity";
import type { Receipt } from "@/lib/receipts";
import { BackToCards } from "./BackToCards";
import { Button } from "./Button";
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
  /** What a Borrow is for where this visitor is, as `borrowUses` words it. */
  borrowFor?: string;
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
  borrowFor = "to trade, bet or rip again",
  bets,
}: Props) {
  const details = useQuery(cardDataRead(reveal.card.address)).data ?? undefined;
  const terms = useQuery(loanLimitsRead());
  const limits = terms.data;
  const limitsFailed = terms.isError && !limits;
  const end = reveal.buybackEndsAt?.getTime();
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (end === undefined) return;
    let timer: ReturnType<typeof setTimeout>;
    const check = () => {
      clearTimeout(timer);
      const time = Date.now();
      setNow(time);
      if (time < end) timer = setTimeout(check, Math.min(end - time, 2_000_000_000));
    };
    check();
    document.addEventListener("visibilitychange", check);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", check);
    };
  }, [end]);
  const expired = end !== undefined && now >= end;

  const name = displayName(reveal.card.name, details?.fullName);
  const fact = (label: string) => details?.facts.find((f) => f.label === label);
  const set = fact("Set")?.value;
  const year = fact("Year")?.value;
  const grade = fact("Grade");
  const cert = fact("Cert number");
  const insured = details?.insuredValue ?? reveal.card.insuredValue;

  const largest =
    limits && !expired && borrowRefusal === undefined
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
  const disabled = selling || !canAct || kept || expired;
  const pop = details?.population;
  const figures = shareFigures({ buyback: reveal.buyback, insured });
  const price = formatUsdc(reveal.buyback);
  const light = tierOf(reveal.card.rarity);
  const priceInfo = buybackInfo({ buyback: reveal.buyback, insured, packPct: pack?.buybackPct });

  return (
    <main className="card-page inspection">
      <div className="card-page-grid">
        <div className="card-page-slab treasury" style={light ? tierStyle(light) : undefined}>
          <BackToCards />
          <CardZoom inspect card={reveal.card.address} url={reveal.card.imageUrl} name={name}>
            <GlowSlab card={reveal.card.address} url={reveal.card.imageUrl} name={name} />
          </CardZoom>
        </div>

        <div className="card-page-body owned-body">
          <div className="owned-head">
            <h1 tabIndex={-1} className={`card-title title-${titleSize(name)}`} title={name}>
              {name}
            </h1>
            <div className="inspection-offer">
              <Tile
                label="Buyback Price"
                value={figures.buyback}
                info={priceInfo ? <Info label="the Buyback Price">{priceInfo}</Info> : undefined}
              />
              {end !== undefined ? (
                <Countdown
                  kind="window"
                  endsAt={Math.floor(end / 1000)}
                  startsAt={Math.floor(end / 1000) - WINDOW_SECS}
                  size="row"
                />
              ) : null}
            </div>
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
              wide={insured === undefined}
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

          {details?.askPrice !== undefined ? (
            <Tile wide label="Listed on Collector Crypt's marketplace" value={dollars(details.askPrice)} />
          ) : null}

          {borrowRefusal ? <p className="muted">{borrowRefusal}</p> : null}
          {bets}
          <PinnedBar className={keepOffered ? "action-bar with-keep" : "action-bar"}>
            {error ? (
              <p className="error" role="alert">
                {error}
              </p>
            ) : null}
            <Button
              variant="primary"
              className="two-line"
              sweep
              disabled={disabled || !onBorrow || borrowRefusal !== undefined}
              onClick={onBorrow}
            >
              Borrow
              <span className="sub">
                {borrowUpTo !== undefined
                  ? `Up to ${formatUsdc(BigInt(Math.round(borrowUpTo * 1e6)))} ${borrowFor}`
                  : " "}
              </span>
            </Button>
            <div className={keepOffered ? "owned-quiet-row two" : "owned-quiet-row"}>
              {keepOffered ? (
                <Button size="compact" disabled={selling || kept} onClick={keep}>
                  {kept ? "Kept" : "Keep"}
                </Button>
              ) : null}
              <Button size="compact" disabled={disabled} onClick={onSell} pending={selling}>
                {selling ? "Selling your Card" : `Sell for ${price}`}
              </Button>
            </div>
          </PinnedBar>
        </div>
      </div>
    </main>
  );
}
