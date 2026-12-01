"use client";

import { type ReactNode, useState } from "react";
import { formatAmount, parseAmount } from "@/lib/amount";
import { NETWORK } from "@/lib/config";
import { formatUsdc } from "@/lib/money";
import type { Market, PmPick } from "@/lib/pm/market";
import { defaultPredictions, type TicketSelection } from "@/lib/ticketAddress";
import { ExplorerLink } from "./ExplorerLink";
import { PmMarkets } from "./PmMarkets";
import { QuickBets } from "./QuickBets";

/** The smallest bet a wallet places with its own USDC. */
const MIN_DIRECT = 1_000_000n;

export type DirectResult = { placed: true; signature: string } | { placed: false; maybe: boolean };

/**
 * A wallet's own bets: the same market list and ticket as the Borrow screen's Predictions tab, with the wallet's USDC in place
 * of a Loan. The amount is held between $1 and the wallet's USDC, with the same $5, $10 and $15 buttons.
 */
export function DirectBets({
  balance,
  onBet,
  fixture,
  initial,
}: {
  /** The wallet's USDC; unknown while it is being read. */
  balance: bigint | undefined;
  onBet: (pick: PmPick, amount: bigint) => Promise<DirectResult>;
  fixture?: { markets: Market[]; now: number };
  /** Where the ticket starts, for the fixture screens. */
  initial?: Extract<TicketSelection, { tab: "predictions" }>;
}) {
  const [selection, setSelection] = useState<Extract<TicketSelection, { tab: "predictions" }>>(
    initial ?? defaultPredictions,
  );
  const [text, setText] = useState("5");
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<{ signature?: string; maybe?: boolean; failed?: boolean }>();
  const range =
    balance !== undefined && balance >= MIN_DIRECT ? { min: MIN_DIRECT, max: balance } : undefined;
  const typed = parseAmount(text);
  const inRange = range !== undefined && typed !== undefined && typed >= range.min && typed <= range.max;
  const amountArea: ReactNode = (
    <>
      <span className="amount-label">Amount</span>
      <div className="amount-row">
        <label className="amount-field">
          <span className="visually-hidden">Amount to bet in dollars</span>
          <span className="amount-sign" aria-hidden="true">
            $
          </span>
          <input
            className="amount-input"
            inputMode="decimal"
            autoComplete="off"
            value={text}
            disabled={busy}
            aria-invalid={!inRange}
            onChange={(e) => setText(e.target.value)}
          />
        </label>
        <QuickBets range={range} amount={typed} busy={busy} onPick={(a) => setText(formatAmount(a))} />
      </div>
      {range && !inRange && (
        <p className="muted amount-note" role="status">
          Bet between {formatUsdc(range.min)} and {formatUsdc(range.max)}.
        </p>
      )}
    </>
  );
  if (balance === 0n)
    return (
      <p className="muted" role="status">
        You have no USDC to bet with.
      </p>
    );
  if (balance !== undefined && balance < MIN_DIRECT)
    return (
      <p className="muted" role="status">
        You need at least {formatUsdc(MIN_DIRECT)} in USDC to bet. You have {formatUsdc(balance)}.
      </p>
    );
  return (
    <>
      {done?.signature && (
        <p role="status" className="bet-done">
          Bet placed <ExplorerLink signature={done.signature} network={NETWORK} what="bet" />
        </p>
      )}
      {done?.failed && <p role="alert">Your bet was not placed, and nothing was spent.</p>}
      {done?.maybe && (
        <p role="alert">We could not confirm your bet. Check your positions below before betting again.</p>
      )}
      <PmMarkets
        fixture={fixture?.markets}
        now={fixture?.now ?? 0}
        selection={selection}
        onSelect={(next) => {
          setDone(undefined);
          setSelection(next);
        }}
        amount={inRange ? typed : undefined}
        amountArea={amountArea}
        busy={busy}
        disabled={busy || !inRange}
        deadlineInfo={(split) => split}
        onBuy={async (pick) => {
          if (!inRange || typed === undefined) return;
          setBusy(true);
          setDone(undefined);
          try {
            const result = await onBet(pick, typed);
            if (result.placed) {
              setDone({ signature: result.signature });
              setSelection(defaultPredictions);
            } else setDone(result.maybe ? { maybe: true } : { failed: true });
          } catch {
            setDone({ failed: true });
          } finally {
            setBusy(false);
          }
        }}
      />
    </>
  );
}
