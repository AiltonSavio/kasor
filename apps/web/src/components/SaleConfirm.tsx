"use client";

import { type SaleOffer, saleConfirmWords } from "@/lib/sale";
import { Button } from "./Button";
import { Dialog } from "./Dialog";
import { InPlace } from "./InPlace";
import { SkLine } from "./Skeletons";

export type SaleAsk =
  /** Collector Crypt is being asked what it pays for the Card now. */
  | { phase: "quoting" }
  /** The offer the last button will sell at. */
  | { phase: "ready"; offer: SaleOffer; changed?: boolean }
  /** No offer could be had; nothing can be sold from here. */
  | { phase: "failed"; message: string };

export function SaleConfirm({
  ask,
  selling,
  onConfirm,
  onBack,
}: {
  ask: SaleAsk | undefined;
  selling: boolean;
  onConfirm: () => void;
  onBack: () => void;
}) {
  const words = ask?.phase === "ready" ? saleConfirmWords(ask.offer.split) : undefined;
  const expiry = ask?.phase === "ready" ? new Date(ask.offer.expiresAt * 1000) : undefined;
  return (
    <Dialog open={ask !== undefined} title="Sell this Card?" onClose={selling ? () => {} : onBack}>
      <div className="sale-confirm">
        {ask?.phase === "failed" ? (
          <InPlace because="screen">{ask.message}</InPlace>
        ) : (
          <>
            <dl className="sale-split confirm-rows" aria-busy={words === undefined}>
              {(
                words?.rows ?? [
                  { label: "Sale price", value: "" },
                  { label: "Loan repayment", value: "" },
                ]
              ).map((row) => (
                <div key={row.label}>
                  <dt>{row.label}</dt>
                  <dd>{words ? row.value : <SkLine width="4.5em" />}</dd>
                </div>
              ))}
              <div className="sale-received">
                <dt>You receive</dt>
                <dd>{words ? words.received : <SkLine width="4.5em" />}</dd>
              </div>
            </dl>
            {words?.exact ? <p className="confirm-exact">{words.exact}</p> : null}
            {expiry ? (
              <p className="confirm-exact">
                Offer expires at{" "}
                <time dateTime={expiry.toISOString()}>
                  {expiry.toLocaleTimeString(undefined, { timeZoneName: "short" })}
                </time>
                . We check the price again if needed.
              </p>
            ) : null}
            <p className="muted confirm-note" role="status">
              {words
                ? `${ask?.phase === "ready" && ask.changed ? "The price changed while you were reading. These are the figures now. " : ""}${words.note}`
                : "Asking the vault what it pays for this Card now."}
            </p>
          </>
        )}
        <div className="actions">
          {ask?.phase === "failed" ? null : (
            <Button
              variant="primary"
              disabled={words === undefined || selling}
              onClick={onConfirm}
              pending={selling}
            >
              {selling ? "Selling your Card" : (words?.yes ?? "Sell the Card")}
            </Button>
          )}
          <Button disabled={selling} onClick={onBack}>
            Back
          </Button>
        </div>
      </div>
    </Dialog>
  );
}
