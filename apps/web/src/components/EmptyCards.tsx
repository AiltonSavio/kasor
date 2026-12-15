"use client";

import { useState } from "react";
import type { EmptyCardsInvite } from "@/lib/emptyCards";
import type { SoldRecord } from "@/lib/history";
import type { ShelfTokens } from "@/lib/yoursShelves";
import { Button } from "./Button";
import { Dialog } from "./Dialog";
import { SoldRow } from "./SoldRow";
import { TokenMark } from "./TokenMark";
import "./empty-cards.css";
import "./yoursCollection.css";

/** Your Cards with no Card held: the clear slab her next Card will stand in, and the one way to get it. */
export function EmptyCards({ invite, tokens }: { invite: EmptyCardsInvite; tokens: ShelfTokens }) {
  const { heading, action } = invite;
  return (
    <section className="vault-empty" aria-live="polite">
      <div className="vault-empty-stage" aria-hidden="true" />
      <h2>{heading}</h2>
      <Button variant="primary" href={action.href}>
        {action.token ? <TokenMark token={action.token} tokens={tokens} size={32} /> : null}
        {action.label}
      </Button>
    </section>
  );
}

/** Sold Cards beside the title while the page holds none: a way in, never the lead. */
export function SoldHistoryChip({ sold }: { sold: readonly SoldRecord[] }) {
  const [open, setOpen] = useState(false);
  if (sold.length === 0) return null;
  return (
    <>
      <Button size="chip" className="sold-chip" aria-haspopup="dialog" onClick={() => setOpen(true)}>
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <path
            d="M4 12a8 8 0 1 0 2.6-5.9M4 4.5v4h4M12 8v4.4l2.8 1.8"
            stroke="currentColor"
            strokeWidth="1.8"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
        Sold history ({sold.length})
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <path d="M9 5l7 7-7 7" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" />
        </svg>
      </Button>
      <Dialog open={open} title="Sold history" onClose={() => setOpen(false)} tall>
        <ul className="yours-card sold-chip-list">
          {sold.map((r) => (
            <SoldRow key={r.card} row={r} />
          ))}
        </ul>
      </Dialog>
    </>
  );
}
