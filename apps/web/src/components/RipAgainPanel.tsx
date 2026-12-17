"use client";

import type { ReactNode } from "react";
import { formatDeadline, type Limits } from "@/lib/borrow";
import { formatCents, formatOwedCents } from "@/lib/money";
import { NO_TRADE_OFFERED } from "@/lib/offers";
import { accentFor, formatPrice, type Pack, packOffer } from "@/lib/packs";
import {
  limitWords,
  noneWords,
  type RipAgainRow,
  ripAgainPacks,
  ripAgainRows,
  startingPack,
  tileLine,
} from "@/lib/ripAgain";
import type { ChoiceOf } from "@/lib/ticketChoice";
import { Button } from "./Button";
import { PackArt } from "./PackArt";
import { PinnedBar } from "./PinnedBar";
import { SkLine } from "./Skeletons";

/**
 * Rip again, the Borrow sheet's third part: the packs this Card can fund, what it borrows towards the one picked and what
 * the wallet adds, and the button that borrows and rips it.
 */
export function RipAgainPanel({
  buyback,
  limits,
  packs,
  packsUnread,
  from,
  walletUsdc,
  walletUnread,
  picked,
  onPick,
  deadline,
  busy,
  cannotBorrow,
  noTrade,
  error,
  emailField,
  email,
  onRip,
}: {
  buyback: bigint;
  limits: Limits;
  /** The pack list, undefined while it loads. */
  packs: readonly Pack[] | undefined;
  /** The pack list could not be read: reads it again. */
  packsUnread?: () => void;
  /** The pack the Card was pulled from, when it is known. */
  from: Pack | undefined;
  /** The wallet's USDC as read on this visit, undefined while it loads. */
  walletUsdc: bigint | undefined;
  /** The wallet's USDC could not be read. */
  walletUnread: boolean;
  picked: string | undefined;
  onPick: (code: string) => void;
  /** When the Loan must be repaid, or undefined when too little time is left to borrow. */
  deadline: bigint | undefined;
  busy: boolean;
  cannotBorrow: string | undefined;
  /** No kind of trade is left to this visitor, so Rip again is the whole sheet. */
  noTrade: boolean;
  error: string | undefined;
  emailField: ReactNode;
  /** The email typed, when one is; `false` when what was typed is not an email. */
  email: string | undefined | false;
  onRip: (choice: ChoiceOf<"pack">) => void;
}) {
  const shown = packs ? ripAgainPacks(packs, from) : undefined;
  const rows =
    shown && walletUsdc !== undefined
      ? ripAgainRows({ packs: shown, buyback, limits, walletUsdc })
      : undefined;
  const code = rows ? startingPack(rows, picked, from?.code) : undefined;
  const row = rows?.find((r) => r.pack.code === code);
  const offer = row?.offer.ok ? row.offer : undefined;
  const none = rows && code === undefined ? noneWords(rows) : undefined;
  const limit = row ? limitWords(row.offer, limits) : undefined;
  const canRip =
    !busy && cannotBorrow === undefined && email !== false && offer !== undefined && deadline !== undefined;
  const rip = () => {
    if (!canRip || !row) return;
    onRip({
      kind: "pack",
      principal: offer.borrow,
      minDeadline: deadline,
      pack: { code: row.pack.code, price: row.price, name: row.pack.name, offer: packOffer(row.pack) },
      ...(email ? { email } : {}),
    });
  };

  return (
    <>
      {noTrade ? <p className="muted rip-no-trade">{NO_TRADE_OFFERED}</p> : null}
      {cannotBorrow ? (
        <p className="error" role="alert">
          {cannotBorrow}
        </p>
      ) : null}
      {none ? <p className="rip-none">{none}</p> : null}
      {walletUnread ? (
        <p className="error" role="alert">
          We could not read your wallet's USDC from the Solana network.
        </p>
      ) : null}
      {shown === undefined && packsUnread ? (
        <div className="rip-unread">
          <p className="error" role="alert">
            We could not read the packs.
          </p>
          <Button onClick={packsUnread}>Try again</Button>
        </div>
      ) : shown === undefined ? (
        <p className="muted" role="status">
          Reading the packs
        </p>
      ) : shown.length === 0 ? (
        <p className="muted">No pack can be ripped right now.</p>
      ) : (
        <fieldset className="rip-packs" aria-label="Pack to rip">
          {shown.map((pack) => (
            <PackTile
              key={pack.code}
              pack={pack}
              row={rows?.find((r) => r.pack.code === pack.code)}
              on={pack.code === code}
              busy={busy}
              onPick={onPick}
            />
          ))}
        </fieldset>
      )}
      {offer ? (
        <>
          <dl className="sale-split confirm-rows rip-figures">
            <div>
              <dt>Borrow</dt>
              <dd>{formatCents(offer.borrow)}</dd>
            </div>
            {offer.topUp > 0n ? (
              <div>
                <dt>From your wallet</dt>
                <dd>{formatCents(offer.topUp)}</dd>
              </div>
            ) : null}
            <div>
              <dt>Fee</dt>
              <dd>{formatOwedCents(offer.fee)}</dd>
            </div>
            <div>
              <dt>Repay</dt>
              <dd>
                {formatOwedCents(offer.repay)}
                {deadline !== undefined ? ` by ${formatDeadline(deadline)}` : ""}
              </dd>
            </div>
          </dl>
          {limit ? <p className="muted rip-note">{limit}</p> : null}
          <p className="muted rip-note">
            {deadline === undefined
              ? "Too little time left to repay."
              : "The most you can lose is this Card."}
          </p>
        </>
      ) : null}
      {emailField}
      <PinnedBar className="ticket-bar">
        {error ? (
          <p className="error" role="alert">
            {error}
          </p>
        ) : null}
        <div className="ticket-actions single">
          <Button variant="primary" sweep disabled={!canRip} onClick={rip}>
            {row ? `Rip again · ${formatPrice(row.pack.price)}` : "Rip again"}
          </Button>
        </div>
      </PinnedBar>
    </>
  );
}

function PackTile({
  pack,
  row,
  on,
  busy,
  onPick,
}: {
  pack: Pack;
  row: RipAgainRow | undefined;
  on: boolean;
  busy: boolean;
  onPick: (code: string) => void;
}) {
  const offered = row?.offer.ok === true;
  return (
    <button
      type="button"
      className={on ? "rip-pack on" : "rip-pack"}
      aria-pressed={on}
      disabled={busy || !offered}
      onClick={() => onPick(pack.code)}
    >
      <span className="rip-pack-art">
        <PackArt pack={pack} accent={accentFor(pack.price)} sizes="96px" />
      </span>
      <span className="rip-pack-name">
        {pack.name} · {formatPrice(pack.price)}
      </span>
      <span className="rip-pack-line">{row ? tileLine(row.offer) : <SkLine width="6em" />}</span>
    </button>
  );
}
