"use client";

import { largestDraw } from "@kasor/sdk";
import { useQuery } from "@tanstack/react-query";
import Link from "next/link";
import { type ReactNode, useRef, useState } from "react";
import { CoinGeckoWords } from "@/components/tokens/CoinGeckoLink";
import { tokenPacksName } from "@/lib/brand";
import { borrowInfo, buybackInfo, shareFigures } from "@/lib/buybackShare";
import { displayName, titleSize } from "@/lib/cardName";
import { STALE_APPROVAL } from "@/lib/checkout/session";
import { cardDataRead, useSalePaused } from "@/lib/data/cards";
import { loanLimitsRead } from "@/lib/data/limits";
import type { Reveal } from "@/lib/flow";
import { insuredOf } from "@/lib/keptPull";
import type { Lending } from "@/lib/lendingOn";
import { formatUsdc } from "@/lib/money";
import { formatRange, type Pack } from "@/lib/packs";
import { cardRarity, TIERS, tierStyle } from "@/lib/rarity";
import type { Receipt } from "@/lib/receipts";
import { mintPath } from "@/lib/routes";
import { SALES_PAUSED } from "@/lib/salePaused";
import { BackToCards } from "./BackToCards";
import { Button } from "./Button";
import { CardZoom } from "./CardZoom";
import { Countdown } from "./Countdown";
import { ExplorerLink } from "./ExplorerLink";
import { GlowSlab } from "./GlowSlab";
import { Info } from "./Info";
import { Pill } from "./Pill";
import { SkLine } from "./Skeletons";
import { TokenAmount } from "./TokenAmount";
import { Treasury } from "./Treasury";
import type { CheckoutBar } from "./tokens/CardCheckout";
import type { CardOriginView } from "./tokens/useCardOrigin";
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
  origin?: Pick<CardOriginView, "token" | "worth" | "destination">;
  onBorrow?: () => void;
  borrowRefusal?: string;
  liveRefusal?: string;
  /** What a Borrow is for where this visitor is, as `borrowUses` words it. */
  borrowFor?: string;
  /** The token checkout the Card was bought through: its Sell for the token, Sell and Keep take the Card's own Sell's place. */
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
  origin,
  onBorrow,
  borrowRefusal,
  liveRefusal,
  borrowFor = "to trade or rip again",
  checkout,
}: Props) {
  const { token, worth } = origin ?? {};
  const details = useQuery(cardDataRead(reveal.card.address)).data ?? undefined;
  const terms = useQuery({ ...loanLimitsRead(), enabled: lending.borrow });
  const limits = terms.data;
  const limitsFailed = terms.isError && !limits;
  const { end, expired } = useBuybackExpiry(reveal.buybackEndsAt);
  const paused = useSalePaused(reveal.card.address);
  const name = displayName(reveal.card.name, details?.fullName);
  const fact = (label: string) => details?.facts.find((f) => f.label === label);
  const setAndYear = [fact("Set")?.value, fact("Year")?.value].filter(Boolean).join(" ");
  const grade = fact("Grade")?.value;
  const cert = fact("Cert number");
  const insured = insuredOf(reveal, details?.insuredValue);
  const rarity = cardRarity({ rarity: reveal.card.rarity, insuredValue: insured }, pack);
  const gradeAndRarity = [grade, rarity?.label].filter(Boolean).join(" · ");

  const largest =
    lending.borrow && limits && !expired && borrowRefusal === undefined
      ? largestDraw({ price: reveal.buyback, limits: limits.limits })
      : undefined;
  const borrowUpTo = largest ? formatUsdc(largest.max) : undefined;
  const keepOffered = !checkout && justRipped === true && onKeep !== undefined;
  const [kept, setKept] = useState(false);
  const keep = () => {
    setKept(true);
    setTimeout(() => onKeep?.(), 700);
  };
  const tier = rarity?.tier;
  const disabled = selling || checkout?.busy !== undefined || !canAct || kept || expired || paused;
  const pop = details?.population;
  const figures = shareFigures({ buyback: reveal.buyback, insured });
  const price = figures.buyback;
  const priceInfo = buybackInfo({ buyback: reveal.buyback, insured, packPct: pack?.buybackPct });
  const about = worth ? (
    <>
      about{" "}
      <TokenAmount
        amount={BigInt(worth.amount)}
        decimals={worth.decimals}
        token={{ symbol: worth.symbol, image: worth.image ?? token?.image }}
      />
    </>
  ) : undefined;

  return (
    <main className="card-page inspection owned-page">
      <div className="card-page-grid">
        <div className="owned-side">
          <Treasury
            className="card-page-slab"
            data-card={reveal.card.address}
            style={tier ? tierStyle(tier) : undefined}
          >
            <BackToCards />
            <CardZoom inspect card={reveal.card.address} url={reveal.card.imageUrl} name={name}>
              <GlowSlab
                card={reveal.card.address}
                url={reveal.card.imageUrl}
                name={name}
                ribbonFrom={{ destination: origin ? origin.destination : null }}
              />
            </CardZoom>
          </Treasury>
          <div className="owned-head">
            <h1 tabIndex={-1} className={`card-title title-${titleSize(name)}`} title={name}>
              {name}
            </h1>
            {gradeAndRarity ? <p className="owned-grade">{gradeAndRarity}</p> : null}
          </div>
        </div>

        <div className="card-page-body owned-body">
          {token ? (
            <Link className="owned-origin" href={mintPath(token.mint)}>
              {token.image ? (
                // biome-ignore lint/performance/noImgElement: a CoinGecko picture from an allowed host, shown small
                <img className="owned-origin-mark" src={token.image} alt="" width={32} height={32} />
              ) : (
                <span className="owned-origin-mark" aria-hidden="true" />
              )}
              <span className="owned-origin-name">{tokenPacksName(token)}</span>
              <span className="owned-origin-go" aria-hidden="true">
                {"\u203a"}
              </span>
            </Link>
          ) : null}

          <section className="owned-sale" aria-label="Sell or keep">
            <div className="owned-sale-head">
              <span className="owned-sale-title">
                Buyback Price
                {priceInfo ? <Info label="the Buyback Price">{priceInfo}</Info> : null}
              </span>
              {end !== undefined ? <Countdown kind="window" endsAt={Math.floor(end / 1000)} /> : null}
            </div>
            {error ? (
              <p className="error" role="alert">
                {error}
              </p>
            ) : null}
            {paused ? (
              <p className="owned-checkout-notice" role="status">
                {SALES_PAUSED}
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
                  {borrowUpTo !== undefined ? `Up to ${borrowUpTo} ${borrowFor}` : "\u00a0"}
                </span>
              </Button>
            ) : null}
            {checkout ? (
              <CheckoutChoices
                checkout={checkout}
                price={price}
                closed={expired || paused}
                about={about}
                borrowShown={lending.borrow}
              />
            ) : (
              <>
                <SaleRow
                  gold={!token && !lending.borrow}
                  label={`Sell for ${price}`}
                  detail="USDC"
                  disabled={disabled}
                  pending={selling}
                  onClick={onSell}
                />
                {about ? <Worth about={about} /> : null}
                {keepOffered ? (
                  <Button
                    variant="quiet"
                    size="text"
                    className="owned-keep"
                    disabled={selling || kept}
                    onClick={keep}
                  >
                    {kept ? "Kept" : "Keep"}
                  </Button>
                ) : null}
              </>
            )}
          </section>

          <dl className="owned-facts">
            {setAndYear || cert ? (
              <div>
                <dt>{setAndYear}</dt>
                <dd>
                  {cert?.href ? (
                    <a href={cert.href} target="_blank" rel="noreferrer">
                      Cert {cert.value}
                    </a>
                  ) : cert ? (
                    `Cert ${cert.value}`
                  ) : null}
                </dd>
              </div>
            ) : null}
            {insured !== undefined ? (
              <div>
                <dt>
                  Insured value
                  <ExplorerLink
                    signature={receipt?.signature}
                    network={receipt?.network ?? "devnet"}
                    what="purchase"
                  />
                </dt>
                <dd>{figures.insured ?? dollars(insured)}</dd>
              </div>
            ) : null}
            {pop ? (
              <div>
                <dt>PSA population</dt>
                <dd>{`${pop.atGrade.toLocaleString("en-US")} of ${pop.total.toLocaleString("en-US")}`}</dd>
              </div>
            ) : null}
            {lending.borrow ? (
              <div>
                <dt>
                  Borrow up to
                  {largest && limits ? (
                    <Info label="the borrow limit">
                      {borrowInfo({
                        maxDrawBps: limits.limits.maxDrawBps,
                        maxLoan: limits.limits.maxLoan,
                        binding: largest.binding,
                      })}
                    </Info>
                  ) : null}
                </dt>
                <dd>
                  {borrowUpTo ??
                    (limits === undefined && !limitsFailed && borrowRefusal === undefined ? (
                      <SkLine width="64px" />
                    ) : (
                      "\u2014"
                    ))}
                </dd>
              </div>
            ) : null}
          </dl>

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

          {liveRefusal ? (
            <p className="muted">{liveRefusal}</p>
          ) : lending.borrow && borrowRefusal ? (
            <p className="muted">{borrowRefusal}</p>
          ) : null}
        </div>
      </div>
    </main>
  );
}

/** One way to sell, the width of the column: what she does on the left, what she gets on the right. */
function SaleRow({
  gold,
  label,
  detail,
  disabled,
  pending,
  onClick,
}: {
  gold: boolean;
  label: ReactNode;
  detail?: ReactNode;
  disabled: boolean;
  pending?: boolean;
  onClick: () => void;
}) {
  const look = gold ? ({ variant: "primary", sweep: true } as const) : ({ variant: "secondary" } as const);
  return (
    <Button
      {...look}
      className="sale-row"
      detail={detail}
      disabled={disabled}
      pending={pending}
      pendingLabel="Selling your Card"
      onClick={onClick}
    >
      {label}
    </Button>
  );
}

/**
 * A token checkout's choices: Sell for the token in gold, naming the amount (one tap sells and swaps; on devnet the
 * sale pays USDC), with the USDC sale as a line of text under it, then Keep until she has kept it. With no sale for the
 * token to offer, the USDC sale is the gold action. The checkout records whichever she takes.
 */
function CheckoutChoices({
  checkout,
  price,
  closed,
  about,
  borrowShown,
}: {
  checkout: CheckoutBar;
  price: string;
  /** Selling is closed: the Buyback Price's window ended, or the buyback's allowance cannot pay it now. */
  closed: boolean;
  /** The Buyback Price's worth in the token: "about 3,714" and the token's icon. */
  about: ReactNode;
  /** Borrow stands above as the gold action. */
  borrowShown: boolean;
}) {
  const { busy, intent, forToken } = checkout;
  const off = !checkout.canDecide || busy !== undefined;
  const selling = busy === "selling";
  // Her sale for the token keeps its gold row until the sold screen draws, also once its amount is no longer read.
  const sellingForToken = selling && intent === "token";
  // The token's amount is no longer read once a sale runs: the row she tapped under keeps its shape and its amount.
  const offered = useRef(checkout.tokenSale);
  if (checkout.tokenSale) offered.current = checkout.tokenSale;
  const tokenSale = checkout.tokenSale ?? (selling ? offered.current : undefined);
  const forTheToken = tokenSale !== undefined || sellingForToken;
  const salePrice = tokenSale?.buyback === undefined ? price : formatUsdc(tokenSale.buyback);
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
      {forTheToken ? (
        <>
          <SaleRow
            gold
            label={
              checkout.notice === STALE_APPROVAL ? (
                "Get a fresh price"
              ) : tokenSale ? (
                <>
                  Sell for{" "}
                  <TokenAmount
                    amount={tokenSale.amount}
                    decimals={tokenSale.decimals}
                    token={tokenSale.token}
                  />
                </>
              ) : (
                "Sell for the token"
              )
            }
            detail={`about ${salePrice}`}
            disabled={off || closed}
            pending={sellingForToken}
            onClick={checkout.onSellForToken}
          />
          <Button
            variant="quiet"
            size="text"
            className="owned-sell-usdc"
            disabled={off || closed}
            pending={selling && !sellingForToken}
            pendingLabel="Selling your Card"
            onClick={checkout.onSell}
          >
            or sell for {salePrice} USDC
          </Button>
        </>
      ) : (
        <SaleRow
          // With no sale for the token to offer, the USDC sale is the main action.
          gold={(!forToken || checkout.noTokenSale) && !borrowShown}
          label={`Sell for ${price}`}
          detail="USDC"
          disabled={off || closed}
          pending={selling}
          onClick={checkout.onSell}
        />
      )}
      {checkout.noTokenSale && about ? <Worth about={about} /> : null}
      {checkout.keepOffered ? (
        <Button
          variant="quiet"
          size="text"
          className="owned-keep"
          disabled={off}
          pending={busy === "keeping"}
          pendingLabel={"Keeping\u2026"}
          onClick={checkout.onKeep}
        >
          Keep
        </Button>
      ) : null}
      {checkout.note ? <p className="owned-checkout-note">{checkout.note}</p> : null}
    </>
  );
}

/** What the Card is worth in its token, at CoinGecko's price, with CoinGecko's credit beside it. */
function Worth({ about }: { about: ReactNode }) {
  return (
    <p className="owned-worth">
      Worth {about} <CoinGeckoWords />
    </p>
  );
}
