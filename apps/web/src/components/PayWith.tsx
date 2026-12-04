"use client";

import { formatDeadline, type Limits, summarise } from "@/lib/borrow";
import { tileName } from "@/lib/cardName";
import type { Reveal } from "@/lib/flow";
import { formatOwed, formatUsdc } from "@/lib/money";
import type { PayOptions, PaySource } from "@/lib/packSplit/pay";
import { formatPrice } from "@/lib/packSplit/view";
import { Button } from "./Button";
import { CardImage } from "./CardImage";
import { Skeleton, SkLine } from "./Skeletons";

/** Pay from the wallet or borrow against one of the Player's Cards, all in one row: Pack Split's seats and the bet sheet share it. */
export function PayWith({
  pay,
  balance,
  failed,
  onRetry,
  reading,
  disabled,
  onPick,
}: {
  pay: PayOptions | undefined;
  balance: bigint | undefined;
  failed: string | undefined;
  onRetry: () => void;
  reading: boolean;
  disabled: boolean;
  onPick: (source: PaySource) => void;
}) {
  const chosen = pay?.chosen;
  const short = pay !== undefined && !pay.wallet.enough && balance !== undefined;
  return (
    <fieldset className="split-pay" aria-label="Pay with">
      <legend className="split-pay-label">Pay with</legend>
      <div className="split-pay-cards">
        <button
          type="button"
          className={`split-pay-source split-pay-wallet${chosen?.kind === "wallet" ? " on" : ""}`}
          aria-pressed={chosen?.kind === "wallet"}
          disabled={disabled || short}
          onClick={() => onPick({ kind: "wallet" })}
        >
          <span className="split-pay-thumb split-pay-wallet-mark" aria-hidden="true">
            <WalletGlyph />
          </span>
          <span className="split-pay-name">Wallet</span>
          <span className="split-pay-amount">
            {balance !== undefined ? formatUsdc(balance) : "…"}
            {short ? <span className="split-pay-note"> · Not enough</span> : null}
          </span>
        </button>
        {failed
          ? null
          : reading || !pay
            ? [0, 1].map((i) => <CardTileSkeleton key={i} />)
            : pay.cards.map(({ reveal, max }) => {
                const on = chosen?.kind === "card" && chosen.card === reveal.card.address;
                const title = tileName(reveal.card.name);
                return (
                  <button
                    key={reveal.card.address}
                    type="button"
                    className={`split-pay-source split-pay-card${on ? " on" : ""}`}
                    aria-pressed={on}
                    disabled={disabled}
                    onClick={() => onPick({ kind: "card", card: reveal.card.address })}
                  >
                    {title.grade ? <span className="split-pay-grade">{title.grade}</span> : null}
                    <span className="split-pay-thumb">
                      <CardImage
                        card={reveal.card.address}
                        url={reveal.card.imageUrl}
                        name={reveal.card.name}
                      />
                    </span>
                    <span className="split-pay-name">{title.name}</span>
                    <span className="split-pay-amount">up to {formatUsdc(max)}</span>
                  </button>
                );
              })}
      </div>
      {failed ? (
        <div className="split-pay-status">
          <p className="error" role="alert">
            {failed}
          </p>
          <Button size="chip" onClick={onRetry}>
            Try again
          </Button>
        </div>
      ) : reading || !pay ? (
        <p className="visually-hidden" role="status">
          Reading your Cards…
        </p>
      ) : null}
    </fieldset>
  );
}

export function BorrowTerms({
  reveal,
  limits,
  price,
}: {
  reveal: Reveal;
  limits: Limits | undefined;
  price: bigint;
}) {
  if (!limits) return null;
  const now = BigInt(Math.floor(Date.now() / 1000));
  const windowEnd = reveal.buybackEndsAt ? BigInt(Math.floor(reveal.buybackEndsAt.getTime() / 1000)) : 0n;
  const terms = summarise({ principal: price, buyback: reveal.buyback, leverage: 1, now, windowEnd, limits });
  return (
    <p className="split-pay-terms">
      Borrow {formatPrice(price)} · fee {formatOwed(terms.fee)}
      {terms.deadline.ok ? ` · repay by ${formatDeadline(terms.deadline.deadline)}` : ""}
    </p>
  );
}

/** A Card tile while the Player's Cards are read: the shape of the tiles to come, so nothing jumps in. */
function CardTileSkeleton() {
  return (
    <span className="split-pay-source split-pay-card split-pay-sk" aria-hidden="true">
      <Skeleton className="split-pay-thumb split-pay-thumb-sk" />
      <span className="split-pay-name">
        <SkLine width="5em" />
      </span>
      <span className="split-pay-amount">
        <SkLine width="4em" />
      </span>
    </span>
  );
}

function WalletGlyph() {
  return (
    <svg width="30" height="30" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path
        d="M4 7.5A2.5 2.5 0 0 1 6.5 5H17v2.5M4 7.5V17a2 2 0 0 0 2 2h13a1 1 0 0 0 1-1v-9a1 1 0 0 0-1-1H6.5A2.5 2.5 0 0 1 4 7.5z"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinejoin="round"
      />
      <path d="M16 13.5h.01" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" />
    </svg>
  );
}
