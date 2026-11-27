"use client";

import { formatUsdc } from "@/lib/money";
import { formatCents } from "@/lib/predict/view";
import type { BetFigures } from "@/lib/predictRun";
import { Dialog } from "./Dialog";

const dollars = (units: bigint | null) => (units === null ? "—" : formatUsdc(units));
const cents = (price: bigint | null) => (price === null ? undefined : formatCents(price));

/** What the dialog says for a set of figures; apart from the component so the words can be tested without a browser. */
export function betConfirmWords(f: BetFigures): {
  title: string;
  lead: string;
  rows: { label: string; value: string; was?: string }[];
  note: string;
  yes: string;
} {
  const stake = formatUsdc(f.amount);
  const was = f.accepted;
  const payout = f.payoutUsd ?? f.contractsMicro;
  const price = cents(f.priceUsd);
  const wasPrice = was ? cents(was.priceUsd) : undefined;
  const rows = [
    ...(price
      ? [{ label: "Entry price", value: price, was: wasPrice !== price ? wasPrice : undefined }]
      : []),
    {
      label: "Pays if right",
      value: dollars(payout),
      was: was && was.payoutUsd !== payout ? formatUsdc(was.payoutUsd) : undefined,
    },
    {
      label: "Fee",
      value: dollars(f.feeUsd),
      was:
        was && was.feeUsd !== null && f.feeUsd !== null && was.feeUsd !== f.feeUsd
          ? formatUsdc(was.feeUsd)
          : undefined,
    },
  ];
  const lower = was !== undefined && payout !== null && payout < was.minPayoutUsd;
  return {
    title: was ? "The price moved" : "Check your bet",
    lead: was
      ? lower
        ? `Your ${stake} on ${f.label} would now pay ${dollars(payout)} if right, below the ${formatUsdc(was.minPayoutUsd)} minimum you were shown.`
        : `The terms for your ${stake} on ${f.label} changed since you were shown them.`
      : `These are the terms for your ${stake} on ${f.label}.`,
    rows,
    note:
      f.stage === "before-loan"
        ? "Nothing has been borrowed yet."
        : `The ${stake} you borrowed is in your wallet. If you don't bet, repay it to get your Card back.`,
    yes: payout === null ? `Bet ${stake}` : `Bet ${stake} to win ${formatUsdc(payout)}`,
  };
}

/**
 * The terms on offer now, put to the Player because they are not the ones the ticket showed: the payout fell below the minimum,
 * the fee rose, or nothing could be shown. Nothing is borrowed, signed or placed unless they agree; closing the dialog is a no.
 */
export function BetConfirm({
  confirm,
}: {
  confirm: { figures: BetFigures; answer: (yes: boolean) => void } | undefined;
}) {
  const words = confirm ? betConfirmWords(confirm.figures) : undefined;
  return (
    <Dialog
      open={confirm !== undefined}
      title={words?.title ?? "Check your bet"}
      onClose={() => confirm?.answer(false)}
    >
      {words ? (
        <div className="bet-confirm">
          <p className="confirm-lead">{words.lead}</p>
          <dl className="sale-split confirm-rows">
            {words.rows.map((row) => (
              <div key={row.label}>
                <dt>{row.label}</dt>
                <dd>
                  {row.value}
                  {row.was ? <s className="confirm-was">{row.was}</s> : null}
                </dd>
              </div>
            ))}
          </dl>
          <p className="muted confirm-note">{words.note}</p>
          <div className="actions">
            <button type="button" className="btn primary" onClick={() => confirm?.answer(true)}>
              {words.yes}
            </button>
            <button type="button" className="btn-quiet" onClick={() => confirm?.answer(false)}>
              Don't bet
            </button>
          </div>
        </div>
      ) : null}
    </Dialog>
  );
}
