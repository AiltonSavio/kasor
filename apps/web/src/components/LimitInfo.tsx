"use client";

import type { DrawBinding } from "@card-margin/sdk";
import { useState } from "react";
import { limitReason } from "@/lib/borrow";

/**
 * A small "i" beside the amount that shows, in a few words, why the most is what it is, when the limit is the Pool's or the
 * single-Loan cap rather than the Card's. Nothing is drawn when the Card sets the most.
 */
export function LimitInfo({ binding }: { binding: DrawBinding }) {
  const [open, setOpen] = useState(false);
  const reason = limitReason(binding);
  if (!reason) return null;
  return (
    <span className="limit-info">
      <button
        type="button"
        className="limit-info-button"
        aria-label="Why is this the most?"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
      >
        i
      </button>
      <span className="limit-reason" role="status" hidden={!open}>
        {reason}
      </span>
    </span>
  );
}
