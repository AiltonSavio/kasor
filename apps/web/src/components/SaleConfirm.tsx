"use client";

import { type SaleOffer, saleConfirmWords } from "@/lib/sale";
import { Dialog } from "./Dialog";
import { Pending } from "./Pending";
import { SkLine } from "./Skeletons";

export type SaleAsk =
  /** Collector Crypt is being asked what it pays for the Card now. */
  | { phase: "quoting" }
  /** The offer the last button will sell at. */
  | { phase: "ready"; offer: SaleOffer; changed?: boolean }
  /** No offer could be had; nothing can be sold from here. */
  | { phase: "failed"; message: string };

/**
 * Before a Card is given up: the price Collector Crypt pays now, the Loan it repays and what is left for the Player, with a
 * last button that names the amount. Nothing is signed until that button is pressed; Back, the close button, Escape and a
 * tap outside all leave the Card and the Loan as they were.
 */
export function SaleConfirm({
  ask,
  selling,
  onConfirm,
  onBack,
}: {
  ask: SaleAsk | undefined;
  /** The sale has been sent: the button shows it and takes no second press. */
  selling: boolean;
  onConfirm: () => void;
  onBack: () => void;
}) {
  const words = ask?.phase === "ready" ? saleConfirmWords(ask.offer.split) : undefined;
  return (
    <Dialog open={ask !== undefined} title="Sell this Card?" onClose={selling ? () => {} : onBack}>
      <div className="sale-confirm">
        {ask?.phase === "failed" ? (
          <p className="error" role="alert">
            {ask.message}
          </p>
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
            <p className="muted confirm-note" role="status">
              {words
                ? `${ask?.phase === "ready" && ask.changed ? "The price changed while you were reading. These are the figures now. " : ""}${words.note}`
                : "Asking Collector Crypt what it pays for this Card now."}
            </p>
          </>
        )}
        <div className="actions">
          {ask?.phase === "failed" ? null : (
            <button
              type="button"
              className="btn primary"
              disabled={words === undefined || selling}
              onClick={onConfirm}
            >
              {selling ? <Pending>Selling your Card</Pending> : (words?.yes ?? "Sell the Card")}
            </button>
          )}
          <button type="button" className="btn secondary" disabled={selling} onClick={onBack}>
            Back
          </button>
        </div>
      </div>
    </Dialog>
  );
}
