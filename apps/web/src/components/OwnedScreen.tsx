"use client";
import { largestDraw } from "@kasor/sdk";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { borrowInfo, buybackInfo, shareFigures } from "@/lib/buybackShare";
import { displayName, titleSize } from "@/lib/cardName";
import { cardDataRead } from "@/lib/data/cards";
import { loanLimitsRead } from "@/lib/data/limits";
import type { Reveal } from "@/lib/flow";
import type { Lending } from "@/lib/lendingOn";
import { formatUsdc } from "@/lib/money";
import { formatRange, type Pack } from "@/lib/packs";
import { pullTier } from "@/lib/pullTier";
import { TIERS, tierOf, tierStyle } from "@/lib/rarity";
import type { Receipt } from "@/lib/receipts";
import { tokenPath } from "@/lib/routes";
import { tokenAmount } from "@/lib/tokenAmount";
import { BackToCards } from "./BackToCards";
import { Button } from "./Button";
import { BuybackTerms } from "./BuybackTerms";
import { CardZoom } from "./CardZoom";
import { ExplorerLink } from "./ExplorerLink";
import { GlowSlab } from "./GlowSlab";
import { Info } from "./Info";
import { Pill } from "./Pill";
import { PinnedBar } from "./PinnedBar";
import { Tile } from "./Tile";
import type { CheckoutBar } from "./tokens/CardCheckout";
import type { CardOrigin } from "./tokens/useCardOrigin";
import { useBuybackExpiry } from "./useBuybackExpiry";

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
  /** Whether Borrow, its tile and its notices are on this screen: `lendingOn` decides. */
  lending: Lending;
  /** The token page the Card was bought on, and its worth there. */
  token?: CardOrigin["token"];
  worth?: CardOrigin["worth"];
  onBorrow?: () => void;
  borrowRefusal?: string;
  /** What a Borrow is for where this visitor is, as `borrowUses` words it. */
  borrowFor?: string;
  bets?: React.ReactNode;
  /** The token checkout the Card was bought through: its Keep, Sell and Sell and get take the Card's own Sell's place. */
  checkout?: CheckoutBar;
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
  lending,
  token,
  worth,
  onBorrow,
  borrowRefusal,
  borrowFor = "to trade, bet or rip again",
  bets,
  checkout,
}: Props) {
  const details = useQuery(cardDataRead(reveal.card.address)).data ?? undefined;
  const terms = useQuery({ ...loanLimitsRead(), enabled: lending.borrow });
  const limits = terms.data;
  const limitsFailed = terms.isError && !limits;
  const { end, expired } = useBuybackExpiry(reveal.buybackEndsAt);
  const name = displayName(reveal.card.name, details?.fullName);
  const fact = (label: string) => details?.facts.find((f) => f.label === label);
  const set = fact("Set")?.value;
  const year = fact("Year")?.value;
  const grade = fact("Grade")?.value;
  const gradeAndRarity = [grade, reveal.card.rarity].filter(Boolean).join(" · ");
  const cert = fact("Cert number");
  const insured = details?.insuredValue ?? reveal.card.insuredValue;

  const largest =
    lending.borrow && limits && !expired && borrowRefusal === undefined
      ? largestDraw({ price: reveal.buyback, limits: limits.limits })
      : undefined;
  const borrowUpTo = largest ? Number(largest.max) / 1e6 : undefined;
  const keepOffered = !checkout && justRipped === true && onKeep !== undefined;
  const [kept, setKept] = useState(false);
  const keep = () => {
    setKept(true);
    setTimeout(() => onKeep?.(), 700);
  };
  const tier = pack && insured !== undefined ? pullTier(pack, insured) : undefined;
  const disabled = selling || checkout?.busy !== undefined || !canAct || kept || expired;
  const pop = details?.population;
  const figures = shareFigures({ buyback: reveal.buyback, insured });
  const price = formatUsdc(reveal.buyback);
  const light = tierOf(reveal.card.rarity);
  const priceInfo = buybackInfo({ buyback: reveal.buyback, insured, packPct: pack?.buybackPct });

  return (
    <main className="card-page inspection">
      <div className="card-page-grid">
        <div
          className="card-page-slab treasury"
          data-card={reveal.card.address}
          style={light ? tierStyle(light) : undefined}
        >
          <BackToCards />
          <CardZoom inspect card={reveal.card.address} url={reveal.card.imageUrl} name={name}>
            <GlowSlab card={reveal.card.address} url={reveal.card.imageUrl} name={name} ring />
          </CardZoom>
        </div>

        <div className="card-page-body owned-body">
          <div className="owned-head">
            <h1 tabIndex={-1} className={`card-title title-${titleSize(name)}`} title={name}>
              {name}
            </h1>
            {set || year ? <p className="muted card-set">{[set, year].filter(Boolean).join(", ")}</p> : null}
            {gradeAndRarity ? <p className="owned-grade">{gradeAndRarity}</p> : null}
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

          <BuybackTerms price={figures.buyback} end={end} info={priceInfo} />
          <div className="stat-row owned-values">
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
            {worth ? (
              <Tile
                label={`In ${worth.symbol}`}
                value={`About ${tokenAmount(BigInt(worth.amount), worth.decimals, worth.symbol)}`}
                wide={insured === undefined}
              />
            ) : null}
            {lending.borrow ? (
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
            ) : null}
          </div>
          {token ? (
            <p className="owned-origin">
              <a href={tokenPath(token.mint)}>Packs for {token.symbol}</a>
            </p>
          ) : null}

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

          {lending.borrow && borrowRefusal ? <p className="muted">{borrowRefusal}</p> : null}
          {bets}
          <PinnedBar className={keepOffered || checkout ? "action-bar with-keep" : "action-bar"}>
            {error ? (
              <p className="error" role="alert">
                {error}
              </p>
            ) : null}
            {lending.borrow ? (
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
            ) : null}
            {checkout ? (
              <CheckoutChoices checkout={checkout} price={price} expired={expired} />
            ) : (
              <div className={keepOffered ? "owned-quiet-row two" : "owned-quiet-row"}>
                {keepOffered ? (
                  <Button size="compact" disabled={selling || kept} onClick={keep}>
                    {kept ? "Kept" : "Keep"}
                  </Button>
                ) : null}
                <Button
                  size={lending.borrow ? "compact" : undefined}
                  variant={lending.borrow ? undefined : "primary"}
                  disabled={disabled}
                  onClick={onSell}
                  pending={selling}
                >
                  {selling ? "Selling your Card" : `Sell for ${price}`}
                </Button>
              </div>
            )}
          </PinnedBar>
        </div>
      </div>
    </main>
  );
}

/** Keep, Sell and Sell and get the token, one weight, none of them gold: the checkout records whichever she takes. */
function CheckoutChoices({
  checkout,
  price,
  expired,
}: {
  checkout: CheckoutBar;
  price: string;
  expired: boolean;
}) {
  const { busy, intent, convertTo } = checkout;
  const off = !checkout.canDecide || busy !== undefined;
  const selling = busy === "selling";
  return (
    <>
      {checkout.notice ? (
        <p className="owned-checkout-notice" role="status">
          {checkout.notice}
        </p>
      ) : null}
      {checkout.recover ? (
        <Button size="compact" onClick={checkout.recover}>
          Resume with wallet
        </Button>
      ) : null}
      <p className="owned-checkout-note">{checkout.note}</p>
      <div className={convertTo ? "owned-quiet-row three" : "owned-quiet-row two"}>
        <Button
          size="compact"
          className="owned-choice"
          disabled={off}
          pending={busy === "keeping"}
          onClick={checkout.onKeep}
        >
          {busy === "keeping" ? "Keeping…" : "Keep"}
        </Button>
        <Button
          size="compact"
          className="owned-choice"
          disabled={off || expired}
          pending={selling && intent !== "token"}
          onClick={checkout.onSell}
        >
          {selling && intent !== "token" ? "Selling your Card" : `Sell for ${price}`}
        </Button>
        {convertTo ? (
          <Button
            size="compact"
            className="owned-choice"
            disabled={off || expired}
            pending={selling && intent === "token"}
            onClick={checkout.onConvert}
          >
            {selling && intent === "token" ? "Selling your Card" : `Sell and get ${convertTo}`}
          </Button>
        ) : null}
      </div>
    </>
  );
}
