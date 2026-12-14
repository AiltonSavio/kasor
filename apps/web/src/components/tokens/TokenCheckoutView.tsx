"use client";

import Link from "next/link";
import type { ReactNode } from "react";
import { destinationOf } from "@/lib/checkout/payment";
import {
  aboutWorth,
  type SellFor,
  SIMULATED_WORDS,
  saleAbout,
  saleNote,
  simulatedDelivery,
  type TokenSaleOffer,
} from "@/lib/checkout/sellFor";
import type { CheckoutCard, DepositQuote } from "@/lib/checkout/session";
import type { JourneyScreen, SaleReceipt } from "@/lib/checkout/tokenJourney";
import { ATTRIBUTION } from "@/lib/coingeckoCredit";
import { NETWORK } from "@/lib/config";
import { explorerTxUrl } from "@/lib/explorer";
import { formatCents, formatExact, formatUsdc } from "@/lib/money";
import { accentFor, type Pack } from "@/lib/packs";
import { cardPath, tokenPath } from "@/lib/routes";
import { tokenAmount } from "@/lib/tokenAmount";
import { mintPath } from "@/lib/tokenPack/mintPath";
import type { PackEligibility, TokenIdentity } from "@/lib/tokenPack/token";
import { Button } from "../Button";
import { PackArt, PackFace } from "../PackArt";
import { Check } from "../Pending";
import { Comparison } from "./Comparison";
import "./token-checkout.css";

export type Busy = "checking" | "selling" | "keeping" | "keeping-usdc" | "quoting" | "swapping";

export type TokenMoves = {
  connect: () => void;
  pay: () => void;
  payWithToken: () => void;
  keep: () => void;
  sell: () => void;
  /** Sell the Card and get the token: the sale, then the swap's quote and the wallet's approval by themselves. */
  sellForToken: () => void;
  quote: () => void;
  swap: () => void;
  keepUsdc: () => void;
  /** A fresh checkout of the same Pack. */
  again: () => void;
};

export type SwapTerms = {
  inAmount: bigint;
  outAmount: bigint;
  minOut: bigint;
  impact: number;
  validForSecs?: number;
  feeLamports?: number;
};

export type TokenCheckoutProps = {
  automatic?: boolean;
  code?: string;
  sealPath?: string;
  sealImage?: string;
  pouchArt?: string;
  compare?: boolean;
  mint: string;
  token: TokenIdentity | undefined;
  pack: Pack | undefined;
  screen: JourneyScreen;
  /** The connected wallet's USDC; undefined with no wallet or while it is read. */
  balance: bigint | undefined;
  walletName: string | undefined;
  /** The Card's Buyback Price in the token, at CoinGecko's price. */
  worth: DepositQuote | undefined;
  quote: SwapTerms | undefined;
  busy: Busy | undefined;
  notice: string | undefined;
  /** The connected wallet is not the checkout's: nothing may be signed until it is. */
  paused: boolean;
  stillOpening: boolean;
  swapped?: boolean;
  saleUnavailable?: boolean;
  limited?: PackEligibility;
  swapsLive: boolean;
  /** The gold Sell for the token, where the Purchase came from a token that can be sold for (or simulated on devnet). */
  tokenSale?: TokenSaleOffer;
  /** Which Sell this device pressed: the receipt says what she asked for. */
  soldFor?: SellFor;
  on: TokenMoves;
};

const STEP_OF: Record<JourneyScreen["kind"], number> = {
  loading: 0,
  failed: 0,
  pay: 0,
  confirming: 0,
  opening: 1,
  reveal: 1,
  kept: 1,
  selling: 2,
  swap: 3,
  swapping: 3,
  done: 3,
};

/** USDC to the cent without its dollar sign, as "31.00 USDC" reads. */
export const usdc = (units: bigint) =>
  units % 10_000n ? formatExact(units) : `${formatCents(units).slice(1)} USDC`;

/** A wallet approval or receipt must preserve the last base unit, even above Number.MAX_SAFE_INTEGER. */
export function exactToken(units: bigint, decimals: number, symbol: string): string {
  const one = 10n ** BigInt(decimals);
  const whole = (units / one).toLocaleString("en-US");
  const fraction = (units % one).toString().padStart(decimals, "0").replace(/0+$/, "");
  return `${whole}${fraction ? `.${fraction}` : ""} ${symbol}`;
}

/** Pay, Reveal, Sell and the token: the step on screen in brass, the rest as dots on one line. */
function Steps({ at, last }: { at: number; last: string }) {
  return (
    <ol className="tc-steps" aria-label="Steps">
      {["Pay", "Reveal", "Sell", last].map((label, i) => (
        <li key={label} aria-current={i === at ? "step" : undefined}>
          {label}
        </li>
      ))}
    </ol>
  );
}

function Slab({ card }: { card: CheckoutCard }) {
  return (
    <div className="tc-slab card-page-slab" data-card={card.address}>
      {card.imageUrl ? (
        // biome-ignore lint/performance/noImgElement: the Player's own Card, as Collector Crypt draws it
        <img className="slab" src={card.imageUrl} alt={card.name} draggable={false} />
      ) : (
        <div className="tc-slab-empty" />
      )}
    </div>
  );
}

/** One line of a receipt; `link` is its transaction, `null` when the purchase names none yet. */
type Row = { label: string; value: ReactNode; strong?: boolean; link?: string | null };

export function Rows({ rows }: { rows: Row[] }) {
  return (
    <dl className="tc-rows">
      {rows.map((row) => {
        const url = row.link ? explorerTxUrl(row.link, NETWORK) : undefined;
        return (
          <div key={row.label} data-strong={row.strong || undefined}>
            <dt>{row.label}</dt>
            <dd>
              {row.value}
              {row.link === undefined ? null : url ? (
                <a
                  className="tc-view"
                  aria-label={`View ${row.label} on Solana Explorer`}
                  href={url}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  View
                </a>
              ) : (
                <span className="tc-view" />
              )}
            </dd>
          </div>
        );
      })}
    </dl>
  );
}

function paymentRows({ paid }: Pick<SaleReceipt, "paid">): Row[] {
  return paid ? [{ label: "Pack paid", value: formatCents(paid.amount), link: paid.signature }] : [];
}

export function saleRows(receipt: SaleReceipt): Row[] {
  return [
    ...paymentRows(receipt),
    { label: "Card sold", value: usdc(receipt.sale), link: receipt.saleSignature },
  ];
}

function VerifiedSale({ receipt }: { receipt: SaleReceipt }) {
  return (
    <section className="tc-box" aria-label="Sale receipt">
      <p className="tc-sub">{receipt.card.name}</p>
      <Rows rows={saleRows(receipt)} />
    </section>
  );
}

/** One swap's terms before she approves it: what goes in, about and at least what comes out, and for how long. */
export function SwapQuote({
  quote: q,
  symbol,
  decimals,
  untitled,
}: {
  quote: SwapTerms;
  symbol: string;
  decimals: number;
  /** Drawn under a heading that already names the swap. */
  untitled?: boolean;
}) {
  const out = (units: bigint) => exactToken(units, decimals, symbol);
  return (
    <section className="tc-box" aria-label={`Swap into ${symbol}`}>
      {untitled ? null : <h2 className="tc-box-title">Swap into {symbol}</h2>}
      <Rows
        rows={[
          { label: "You swap", value: usdc(q.inAmount) },
          { label: "You get about", value: out(q.outAmount) },
          { label: "At least", value: out(q.minOut) },
          { label: "Price impact", value: `${(q.impact * 100).toFixed(1)}%` },
          ...(q.feeLamports === undefined
            ? []
            : [
                { label: "Network fee", value: `${q.feeLamports / 1e9} SOL` },
                { label: "Jupiter route fees", value: "Included" },
              ]),
          ...(q.validForSecs === undefined
            ? []
            : [{ label: "Quote valid", value: `about ${q.validForSecs} s` }]),
        ]}
      />
    </section>
  );
}

function Credit() {
  return (
    <p className="tc-credit">
      <a href={ATTRIBUTION.url} target="_blank" rel="noopener noreferrer">
        {ATTRIBUTION.text}
      </a>
    </p>
  );
}

/** Ana's own checkout of one Pack for a token (design J1): pay, reveal, keep or sell, then her token. */
export function TokenCheckoutView(props: TokenCheckoutProps) {
  const { screen, token } = props;
  return (
    <main className="tc">
      <Steps at={STEP_OF[screen.kind]} last={token?.symbol ?? "Token"} />
      {props.notice ? (
        <p className="tc-notice" role="alert">
          {props.notice}
        </p>
      ) : null}
      <Body {...props} symbol={token?.symbol ?? "the token"} />
    </main>
  );
}

function Body(props: TokenCheckoutProps & { symbol: string }): ReactNode {
  const { screen, pack, token, symbol, busy, on, paused, mint } = props;
  const tokenName = token?.name ?? symbol;
  const usdcOnly = destinationOf(mint) === null;
  const backToToken = (
    <Link className="tc-text" href={props.automatic ? mintPath(mint, props.code) : tokenPath(mint)}>
      Packs for {tokenName}
    </Link>
  );
  switch (screen.kind) {
    case "loading":
      return <p className="tc-note">Reading your checkout…</p>;
    case "failed":
      return (
        <>
          <p className="tc-notice" role="alert">
            {screen.message}
          </p>
          {props.swapped ? (
            <p className="tc-note" role="status">
              Your swap went through. The USDC stays in your wallet.
              {props.balance !== undefined ? ` Wallet: ${usdc(props.balance)}` : null}
            </p>
          ) : null}
          {backToToken}
        </>
      );
    case "pay": {
      if (!pack) return <p className="tc-note">Reading the Pack…</p>;
      const cost = BigInt(Math.round(pack.price * 1_000_000));
      const short = props.balance !== undefined && props.balance < cost;
      return (
        <>
          <header className="tc-head">
            <h1 className="tc-title">{pack.name}</h1>
            <p className="tc-sub">
              For {tokenName} · Solana {NETWORK}
            </p>
            <p className="tc-note tc-mint">{mint}</p>
          </header>
          <div className="tc-pack">
            {props.pouchArt ? (
              <PackFace src={props.pouchArt} price={pack.price} category={pack.category.label} />
            ) : (
              <PackArt
                sealPath={props.sealPath}
                sealImage={props.sealImage}
                pack={pack}
                accent={accentFor(pack.price)}
                priority="high"
                sizes="240px"
              />
            )}
          </div>
          {props.compare && token && (
            <>
              <Comparison token={token} pack={pack} aboveUsdc={props.limited?.unquotable?.aboveUsdc} />
              <p className="tc-note">
                {props.swapsLive
                  ? "Paying in the destination token and converting a sale back requires two trades. Each has its own costs."
                  : "Swaps are unavailable. Payments and sales use USDC. Token estimates are for comparison only."}
              </p>
            </>
          )}
          <section className="tc-box">
            <Rows
              rows={[
                { label: "Pack", value: formatCents(cost) },
                { label: "You pay", value: usdc(cost), strong: true },
              ]}
            />
            {props.balance === undefined ? null : <p className="tc-wallet">Wallet: {usdc(props.balance)}</p>}
          </section>
          {props.swapped ? (
            <p className="tc-note" role="status">
              Your swap went through. Only the Pack payment remains.
            </p>
          ) : null}
          {short ? <p className="tc-note">You need more USDC to pay for this Pack.</p> : null}
          {props.walletName ? (
            <Button
              variant="primary"
              sweep
              onClick={on.pay}
              pending={busy === "checking"}
              disabled={paused || short || props.balance === undefined}
            >
              Rip · {formatUsdc(cost)}
            </Button>
          ) : (
            <Button variant="primary" onClick={on.connect}>
              Connect wallet
            </Button>
          )}
          {props.swapsLive && props.walletName && !props.swapped && !(props.automatic && usdcOnly) ? (
            <Button
              variant="quiet"
              size="text"
              className="tc-text"
              onClick={on.payWithToken}
              disabled={paused || busy !== undefined || props.balance === undefined}
            >
              {props.automatic ? `Pay with ${symbol}` : "Pay with another token"}
            </Button>
          ) : null}
          <p className="tc-note">
            One approval to pay in USDC. Network fees are paid in SOL. Keep your Card or sell it for USDC.
            {usdcOnly
              ? null
              : props.swapsLive
                ? ` Swapping the sale proceeds into ${symbol} is optional and costs another swap fee, even if you paid in ${symbol}. Review the quote before approving.`
                : " No token swap is available."}
          </p>
          {props.automatic && backToToken}
          {props.limited ? <p className="tc-note">{props.limited.reason}</p> : null}
        </>
      );
    }
    case "confirming":
      return (
        <header className="tc-head">
          <h1 className="tc-title">Confirming your payment</h1>
          <p className="tc-note" aria-live="polite">
            We’re checking your Pack reservation and payment. If you paid, your Pack opens here. You won’t pay
            twice.
          </p>
        </header>
      );
    case "opening":
      return (
        <header className="tc-head">
          <h1 className="tc-title">Opening your Pack</h1>
          <p className="tc-note" aria-live="polite">
            {props.stillOpening
              ? "Your Pack is still opening. Your Card shows here once it lands."
              : "Your Pack is paid for. Your Card shows here in a moment."}
          </p>
        </header>
      );
    case "reveal": {
      const price = screen.buyback === undefined ? undefined : formatCents(screen.buyback);
      const worth = props.worth && props.worth.amount !== "0" ? props.worth : undefined;
      return (
        <>
          <h1 className="tc-title">{screen.card.name}</h1>
          <Slab card={screen.card} />
          <div className="tc-price">
            <span>Buyback Price</span>
            <strong>{price ?? (props.saleUnavailable ? "Sale unavailable" : "…")}</strong>
          </div>
          {worth ? (
            <>
              <p className="tc-note" aria-live="polite">
                About {tokenAmount(BigInt(worth.amount), worth.decimals, worth.symbol)} at CoinGecko's price
              </p>
              <Credit />
            </>
          ) : null}
          {screen.canDecide && !props.walletName ? (
            <Button variant="primary" onClick={on.connect}>
              Connect wallet
            </Button>
          ) : screen.canDecide ? (
            <>
              <p className="tc-note">
                Selling is final. {saleNote(destinationOf(mint), props.tokenSale) ?? "You keep the USDC."}
              </p>
              {props.tokenSale ? (
                <Button
                  variant="primary"
                  className="two-line"
                  onClick={on.sellForToken}
                  pending={busy === "selling" && props.soldFor === "token"}
                  disabled={busy !== undefined || price === undefined || paused}
                >
                  {busy === "selling" && props.soldFor === "token"
                    ? "Selling…"
                    : `Sell for ${props.tokenSale.symbol}`}
                  <span className="sub">{saleAbout(props.tokenSale)}</span>
                </Button>
              ) : null}
              <Button
                variant={usdcOnly ? "primary" : "secondary"}
                onClick={on.sell}
                pending={busy === "selling" && props.soldFor !== "token"}
                disabled={busy !== undefined || price === undefined || paused}
              >
                {busy === "selling" && props.soldFor !== "token" ? "Selling…" : "Sell for USDC"}
              </Button>
              <Button
                variant="secondary"
                onClick={on.keep}
                pending={busy === "keeping"}
                disabled={busy !== undefined || paused}
              >
                {busy === "keeping" ? "Keeping…" : "Keep the Card"}
              </Button>
            </>
          ) : null}
        </>
      );
    }
    case "selling":
      return (
        <>
          <h1 className="tc-title">{screen.card.name}</h1>
          <Slab card={screen.card} />
          <p className="tc-note" aria-live="polite">
            Checking your sale. You can close this page and return to this checkout for the result.
          </p>
          <Rows rows={[{ label: "Card sale", value: "Pending", link: screen.signature }]} />
        </>
      );
    case "swap": {
      const q = props.quote;
      // The quote's figures wait for the token's own decimals: shown in any other unit they would mislead.
      const decimals = token?.decimals;
      return (
        <>
          <header className="tc-head tc-left">
            <h1 className="tc-title">
              Sold for {formatCents(screen.sale)} <Check />
            </h1>
            <p className="tc-sub">{usdc(screen.sale)} is in your wallet.</p>
          </header>
          <VerifiedSale receipt={screen} />
          {screen.usdcKept ? (
            <p className="tc-note tc-left">
              You kept the USDC in your wallet. You can still swap it into {symbol}.
            </p>
          ) : null}
          {q && decimals !== undefined ? <SwapQuote quote={q} symbol={symbol} decimals={decimals} /> : null}
          {screen.canDecide ? (
            <>
              {q ? (
                <Button
                  variant="primary"
                  onClick={on.swap}
                  pending={busy === "swapping"}
                  disabled={busy !== undefined || paused || decimals === undefined}
                >
                  {busy === "swapping" ? "Approve in your wallet…" : `Swap into ${symbol}`}
                </Button>
              ) : (
                <Button
                  variant="primary"
                  onClick={on.quote}
                  pending={busy === "quoting"}
                  disabled={busy !== undefined || paused}
                >
                  {busy === "quoting" ? "Pricing the swap…" : `Get a quote into ${symbol}`}
                </Button>
              )}
              {screen.usdcKept ? null : (
                <Button
                  variant="secondary"
                  onClick={on.keepUsdc}
                  pending={busy === "keeping-usdc"}
                  disabled={busy !== undefined || paused}
                >
                  {busy === "keeping-usdc" ? "Keeping…" : "Keep USDC"}
                </Button>
              )}
            </>
          ) : null}
        </>
      );
    }
    case "swapping":
      return (
        <>
          <header className="tc-head tc-left">
            <h1 className="tc-title">Swapping into {symbol}</h1>
            <p className="tc-note" aria-live="polite">
              Your {usdc(screen.sale)} is on its way into {symbol}. You can close this page: it shows here
              once it is final.
            </p>
          </header>
          <VerifiedSale receipt={screen} />
        </>
      );
    case "done": {
      const swap = screen.swap;
      const got = swap ? exactToken(swap.amount, swap.decimals, symbol) : undefined;
      // Devnet after Sell for the token: what mainnet would have delivered, marked simulated, never as arrived.
      const simulated =
        screen.ending === "no-swaps-here" && props.soldFor === "token"
          ? aboutWorth(props.worth, symbol)
          : undefined;
      const rows: Row[] = [
        ...saleRows(screen),
        ...(swap && got ? [{ label: "Swapped", value: got, link: swap.signature }] : []),
        ...(simulated ? [{ label: SIMULATED_WORDS.row(symbol), value: simulated }] : []),
      ];
      return (
        <>
          <header className="tc-head">
            <p className="tc-amount">{got ?? usdc(screen.sale)}</p>
            <p className="tc-sub">
              {screen.ending === "swap-checking" ? "from the Card sale" : "in your wallet"}
            </p>
          </header>
          {simulated ? (
            <p className="tc-note">
              {SIMULATED_WORDS.at(simulated)} {simulatedDelivery(symbol, usdc(screen.sale))}
            </p>
          ) : screen.ending === "no-swaps-here" ? (
            <p className="tc-note">On devnet no sale is swapped: the USDC stays in your wallet.</p>
          ) : null}
          {screen.ending === "swap-checking" ? (
            <p className="tc-note">
              A swap landed that Kasor is still checking. No new swap is offered meanwhile.
            </p>
          ) : null}
          <section className="tc-box">
            <p className="tc-sub">{screen.card.name}</p>
            <Rows rows={rows} />
          </section>
          {!props.automatic && (
            <Button variant="primary" onClick={on.again}>
              Open another Pack
            </Button>
          )}
          {backToToken}
        </>
      );
    }
    case "kept":
      return (
        <>
          <h1 className="tc-title">{screen.card.name} is yours</h1>
          <Slab card={screen.card} />
          <p className="tc-note">No sale was made. The Card is in your wallet.</p>
          <section className="tc-box">
            <Rows
              rows={[
                ...paymentRows(screen),
                {
                  label: "Buyback Price",
                  value: screen.buyback === undefined ? "Unavailable" : formatCents(screen.buyback),
                },
              ]}
            />
          </section>
          <Button variant="primary" href={cardPath(screen.card.address)}>
            See your Card
          </Button>
          {backToToken}
        </>
      );
  }
}
