"use client";

import { useEffect, useState } from "react";
import { windowLeft } from "@/lib/cardData";
import { type LimitsRead, readLimits } from "@/lib/chain";
import type { Reveal } from "@/lib/flow";
import { formatUsdc, maxDraw } from "@/lib/money";
import type { AppWallet } from "@/lib/wallet/types";
import { Badge } from "./Badge";
import { CardImage } from "./CardImage";
import { Pending } from "./Pending";
import { Stage } from "./Stage";

export function RevealScreen({
  reveal,
  selling,
  error,
  wallet,
  onKeep,
  onSell,
  onBorrow,
  note,
}: {
  reveal: Reveal;
  selling?: boolean;
  error?: string;
  wallet?: AppWallet;
  /** The Reveal after a rip offers Keep; a Card's own screen does not. */
  onKeep?: () => void;
  onSell: () => void;
  onBorrow?: () => void;
  /** A line under the buttons, for example why borrowing is not offered. */
  note?: string;
}) {
  const [limits, setLimits] = useState<LimitsRead>();
  useEffect(() => {
    readLimits().then(setLimits, () => undefined);
  }, []);
  const price = formatUsdc(reveal.buyback);
  const left = windowLeft(reveal.buybackEndsAt, new Date());
  const borrowUpTo = limits
    ? formatUsdc(maxDraw(reveal.buyback, limits.limits.maxDrawBps, limits.limits.maxLoan))
    : undefined;

  return (
    <main className="screen">
      <Stage badge={<Badge label="Buyback Price" amount={price} />}>
        <CardImage card={reveal.card.address} url={reveal.card.imageUrl} name={reveal.card.name} />
      </Stage>
      <div className="below">
        <h1 className={reveal.card.name.length > 18 ? "title long" : "title"}>{reveal.card.name}</h1>
        {left ? (
          <p className="muted window-left">
            Buyback Window <strong>{left}</strong>
          </p>
        ) : null}
      </div>
      <div className="actions">
        {error ? (
          <p className="error" role="alert">
            {error}
          </p>
        ) : null}
        <div className="row">
          {onKeep ? (
            <button type="button" className="btn secondary" onClick={onKeep} disabled={selling}>
              Keep
            </button>
          ) : null}
          <button type="button" className="btn secondary" onClick={onSell} disabled={selling || !wallet}>
            {selling ? <Pending>Selling your Card</Pending> : `Sell for ${price}`}
          </button>
        </div>
        {note ? <p className="muted">{note}</p> : null}
        <button
          type="button"
          className="btn primary two-line"
          disabled={selling || !wallet || (!onBorrow && Boolean(note))}
          onClick={onBorrow}
        >
          Borrow and trade
          <span className="sub">{borrowUpTo ? `Borrow up to ${borrowUpTo}` : "\u00a0"}</span>
        </button>
      </div>
    </main>
  );
}
