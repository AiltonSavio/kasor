"use client";

import Link from "next/link";
import type { ReactNode } from "react";
import type { CheckoutCard, DepositQuote } from "@/lib/checkout/session";
import type { JourneyScreen } from "@/lib/checkout/tokenJourney";
import { ATTRIBUTION } from "@/lib/coingeckoCredit";
import { NETWORK } from "@/lib/config";
import { explorerTxUrl } from "@/lib/explorer";
import { formatUsdc } from "@/lib/money";
import { accentFor, type Pack } from "@/lib/packs";
import { cardPath, tokenPath } from "@/lib/routes";
import type { TokenIdentity } from "@/lib/tokenPack/token";
import { formatTokenAmount } from "@/lib/tokenPay";
import { Button } from "../Button";
import { PackArt } from "../PackArt";
import "./token-checkout.css";

export type Busy = "selling" | "keeping" | "quoting" | "swapping";

export type TokenMoves = {
  connect: () => void;
  pay: () => void;
  payWithToken: () => void;
  keep: () => void;
  sell: () => void;
  quote: () => void;
  swap: () => void;
  keepUsdc: () => void;
};

export type SwapTerms = { inAmount: bigint; outAmount: bigint; minOut: bigint; impact: number };

type Props = {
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
  keptUsdc: boolean;
  busy: Busy | undefined;
  notice: string | undefined;
  /** The connected wallet is not the checkout's: nothing may be signed until it is. */
  paused: boolean;
  stillOpening: boolean;
  swapsLive: boolean;
  on: TokenMoves;
};

const STEPS = ["Pay", "Reveal", "Sell", "Receive"] as const;
const STEP_OF: Record<JourneyScreen["kind"], number> = {
  loading: 0,
  failed: 0,
  pay: 0,
  opening: 1,
  reveal: 1,
  kept: 1,
  selling: 2,
  swap: 3,
  swapping: 3,
  done: 3,
};

function Slab({ card }: { card: CheckoutCard }) {
  return (
    <div className="tc-slab">
      {card.imageUrl ? (
        // biome-ignore lint/performance/noImgElement: the Player's own Card, as Collector Crypt draws it
        <img src={card.imageUrl} alt={card.name} draggable={false} />
      ) : (
        <div className="tc-slab-empty" />
      )}
    </div>
  );
}

function Rows({ rows }: { rows: [string, ReactNode][] }) {
  return (
    <dl className="tc-rows">
      {rows.map(([label, value]) => (
        <div key={label}>
          <dt>{label}</dt>
          <dd>{value}</dd>
        </div>
      ))}
    </dl>
  );
}

function TxLink({ signature }: { signature: string | undefined }) {
  const url = signature ? explorerTxUrl(signature, NETWORK) : undefined;
  return url ? (
    <a className="tc-view" href={url} target="_blank" rel="noopener noreferrer">
      View
    </a>
  ) : null;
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

/** Ana's own checkout of one Pack for a token: pay, reveal, keep or sell, then her token. */
export function TokenCheckoutView(props: Props) {
  const { screen, token, mint } = props;
  const symbol = token?.symbol ?? "the token";
  const step = STEP_OF[screen.kind];
  return (
    <main className="tc">
      <ol className="tc-steps" aria-label="Steps">
        {STEPS.map((label, i) => (
          <li key={label} data-on={i === step || undefined} data-done={i < step || undefined}>
            {i === 3 && token ? token.symbol : label}
          </li>
        ))}
      </ol>
      {props.notice ? (
        <p className="tc-notice" role="alert">
          {props.notice}
        </p>
      ) : null}
      <Body {...props} symbol={symbol} />
      <p className="tc-back">
        <Link href={tokenPath(mint)}>Packs for {token?.name ?? "this token"}</Link>
      </p>
    </main>
  );
}

function Body(props: Props & { symbol: string }): ReactNode {
  const { screen, pack, token, symbol, busy, on, paused, mint } = props;
  switch (screen.kind) {
    case "loading":
      return <p className="tc-note">Reading your checkout…</p>;
    case "failed":
      return (
        <p className="tc-notice" role="alert">
          {screen.message}
        </p>
      );
    case "pay": {
      if (!pack) return <p className="tc-note">Reading the Pack…</p>;
      const cost = BigInt(Math.round(pack.price * 1_000_000));
      return (
        <>
          <h1 className="tc-title">{pack.name}</h1>
          <p className="tc-sub">For {token?.name ?? symbol}</p>
          <div className="tc-pack">
            <PackArt pack={pack} accent={accentFor(pack.price)} priority="high" sizes="240px" />
          </div>
          <Rows rows={[["You pay", `${formatUsdc(cost)} USDC`]]} />
          {props.balance === undefined ? null : (
            <p className="tc-note">
              {props.walletName}: {formatUsdc(props.balance)} USDC
            </p>
          )}
          {props.walletName ? (
            <Button variant="primary" sweep onClick={on.pay} disabled={paused}>
              Rip · {formatUsdc(cost)}
            </Button>
          ) : (
            <Button variant="primary" onClick={on.connect}>
              Connect wallet
            </Button>
          )}
          {props.swapsLive && props.walletName ? (
            <Button variant="quiet" size="text" onClick={on.payWithToken} disabled={paused}>
              Pay with another token
            </Button>
          ) : null}
          <p className="tc-note">
            {token === undefined || token.mint !== mint || symbol === "USDC"
              ? "If you sell the Card, its USDC stays in your wallet."
              : `If you sell the Card, its USDC is swapped into ${symbol}.`}
          </p>
        </>
      );
    }
    case "opening":
      return (
        <p className="tc-note" aria-live="polite">
          {props.stillOpening
            ? "Your Pack is still opening. Your Card shows here once it lands."
            : "Your Pack is paid for and opening. Your Card shows here in a moment."}
        </p>
      );
    case "reveal": {
      const price = screen.buyback === undefined ? undefined : formatUsdc(screen.buyback);
      const worth = props.worth;
      return (
        <>
          <h1 className="tc-title">{screen.card.name}</h1>
          <Slab card={screen.card} />
          <Rows rows={[["Buyback Price", price ?? "reading…"]]} />
          {worth && worth.amount !== "0" ? (
            <p className="tc-note" aria-live="polite">
              About {formatTokenAmount(BigInt(worth.amount), worth.decimals, "down")} {worth.symbol} at
              CoinGecko's price
            </p>
          ) : null}
          {screen.canDecide ? (
            <>
              <Button
                variant="primary"
                onClick={on.sell}
                pending={busy === "selling"}
                disabled={busy !== undefined || price === undefined || paused}
              >
                {busy === "selling" ? "Selling…" : worth ? `Sell and get ${worth.symbol}` : "Sell for USDC"}
              </Button>
              <Button
                variant="secondary"
                onClick={on.keep}
                pending={busy === "keeping"}
                disabled={busy !== undefined}
              >
                {busy === "keeping" ? "Keeping…" : "Keep the Card"}
              </Button>
              <p className="tc-note">Selling is final. Keeping makes no sale.</p>
            </>
          ) : null}
          {worth && worth.amount !== "0" ? <Credit /> : null}
        </>
      );
    }
    case "selling":
      return (
        <>
          <h1 className="tc-title">{screen.card.name}</h1>
          <Slab card={screen.card} />
          <p className="tc-note" aria-live="polite">
            Your sale is on its way. You can close this page: it shows here once it is confirmed.
          </p>
        </>
      );
    case "swap": {
      const sold = formatUsdc(screen.sale);
      const q = props.quote;
      const decimals = token?.decimals ?? 0;
      const out = (units: bigint) => `${formatTokenAmount(units, decimals, "down")} ${symbol}`;
      return (
        <>
          <h1 className="tc-title">Sold for {sold}</h1>
          <p className="tc-sub">{sold} USDC is in your wallet.</p>
          {props.keptUsdc ? (
            <p className="tc-note">Your USDC stays in your wallet. You can swap it here later.</p>
          ) : q ? (
            <section className="tc-box" aria-label={`Swap into ${symbol}`}>
              <h2>Swap into {symbol}</h2>
              <Rows
                rows={[
                  ["You swap", `${formatUsdc(q.inAmount)} USDC`],
                  ["You get about", out(q.outAmount)],
                  ["At least", out(q.minOut)],
                  ["Price impact", `${(q.impact * 100).toFixed(1)}%`],
                ]}
              />
            </section>
          ) : null}
          {screen.canDecide && !props.keptUsdc ? (
            <>
              {q ? (
                <Button
                  variant="primary"
                  onClick={on.swap}
                  pending={busy === "swapping"}
                  disabled={busy !== undefined || paused}
                >
                  {busy === "swapping" ? "Approve in your wallet…" : `Swap into ${symbol}`}
                </Button>
              ) : (
                <Button
                  variant="primary"
                  onClick={on.quote}
                  pending={busy === "quoting"}
                  disabled={busy !== undefined}
                >
                  {busy === "quoting" ? "Getting a quote…" : `Get a quote into ${symbol}`}
                </Button>
              )}
              <Button variant="secondary" onClick={on.keepUsdc} disabled={busy !== undefined}>
                Keep USDC
              </Button>
            </>
          ) : null}
        </>
      );
    }
    case "swapping":
      return (
        <>
          <h1 className="tc-title">Swapping into {symbol}</h1>
          <p className="tc-note" aria-live="polite">
            Your swap of {formatUsdc(screen.sale)} USDC is on its way. You can close this page: it shows here
            once it is final.
          </p>
        </>
      );
    case "done": {
      const swap = screen.swap;
      const got = swap ? `${formatTokenAmount(swap.amount, swap.decimals, "down")} ${symbol}` : undefined;
      return (
        <>
          <h1 className="tc-title">{got ?? `${formatUsdc(screen.sale)} USDC`}</h1>
          <p className="tc-sub">in your wallet</p>
          {screen.ending === "no-swaps-here" ? (
            <p className="tc-note">On devnet no sale is swapped: the USDC stays in your wallet.</p>
          ) : null}
          {screen.ending === "swap-checking" ? (
            <p className="tc-note">
              A swap landed that Kasor is still checking. No new swap is offered meanwhile.
            </p>
          ) : null}
          <Rows
            rows={[
              ["Card sold", formatUsdc(screen.sale)],
              ...(swap
                ? ([
                    [
                      "Swapped",
                      <span key="s">
                        {got} <TxLink signature={swap.signature} />
                      </span>,
                    ],
                  ] as [string, ReactNode][])
                : []),
            ]}
          />
          <Button variant="primary" href={tokenPath(props.mint)}>
            Open another Pack
          </Button>
        </>
      );
    }
    case "kept":
      return (
        <>
          <h1 className="tc-title">{screen.card.name} is yours</h1>
          <Slab card={screen.card} />
          <p className="tc-note">No sale was made. The Card is in your wallet.</p>
          <Button variant="primary" href={cardPath(screen.card.address)}>
            See your Card
          </Button>
        </>
      );
  }
}
