"use client";

import { formatUsdc } from "@/lib/money";
import type { BetFigures } from "@/lib/predictRun";
import { Dialog } from "./Dialog";

const dollars = (units: bigint | null) => (units === null ? "-" : formatUsdc(units));

/** The bet's own figures, asked again before anything is signed because they differ from what the ticket showed. */
export function BetConfirm({
  confirm,
}: {
  confirm: { figures: BetFigures; answer: (yes: boolean) => void } | undefined;
}) {
  const f = confirm?.figures;
  const contracts =
    f?.contractsMicro != null
      ? (Number(f.contractsMicro) / 1_000_000).toFixed(2).replace(/0$/, "").replace(/\.$/, "")
      : "-";
  return (
    <Dialog open={confirm !== undefined} title="Confirm your bet" onClose={() => confirm?.answer(false)}>
      <div className="bet-confirm">
        <p className="subtitle">
          {f?.moved ? "These are the figures for your bet now. Check them before you place it." : "Your bet."}
        </p>
        <div className="stat-row">
          <div className="stat-tile">
            <span className="stat-label">Contracts</span>
            <span className="stat-value">{contracts}</span>
          </div>
          <div className="stat-tile">
            <span className="stat-label">Pays if right</span>
            <span className="stat-value">{dollars(f?.payoutUsd ?? null)}</span>
          </div>
          <div className="stat-tile">
            <span className="stat-label">Fee</span>
            <span className="stat-value">{dollars(f?.feeUsd ?? null)}</span>
          </div>
          <div className="stat-tile">
            <span className="stat-label">Cost</span>
            <span className="stat-value">{dollars(f?.costUsd ?? null)}</span>
          </div>
        </div>
        <div className="actions">
          <button type="button" className="btn primary" onClick={() => confirm?.answer(true)}>
            Place bet
          </button>
          <button type="button" className="btn-quiet" onClick={() => confirm?.answer(false)}>
            Cancel
          </button>
        </div>
      </div>
    </Dialog>
  );
}
