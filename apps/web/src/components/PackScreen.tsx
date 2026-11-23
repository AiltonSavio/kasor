"use client";

import { type ReactNode, useState } from "react";
import { commonRange, epicOdds, formatOdds, formatRange, type Pack } from "@/lib/packs";
import { RISKS } from "@/lib/risks";
import { Dialog } from "./Dialog";
import { PackCarousel } from "./PackCarousel";
import { PackDetails } from "./PackDetails";

export type PackScreenProps = {
  packs: Pack[] | undefined;
  packsError: boolean;
  onRetryPacks: () => void;
  index: number;
  onIndex: (next: number) => void;
  /** The wallet button in the header. */
  walletButton: ReactNode;
  /** The connect dialog (closed unless opened from the header or the Rip button). */
  connectDialog: ReactNode;
  /** "Your share is ready", above the carousel. */
  collect: ReactNode;
  /** The contents of the Your Cards sheet. */
  yours: ReactNode;
  /** The rip button's state. */
  rip: { label: string; disabled: boolean; hint?: ReactNode; onRip: (pack: Pack) => void };
  /** The devnet strip under the button: balance, starter funds, the demo wallet note. */
  devnet: ReactNode;
  error?: string;
  leaving: boolean;
};

/** The first screen: a pack to choose and rip. No cards, no landing text. */
export function PackScreen(p: PackScreenProps) {
  const [sheet, setSheet] = useState<"details" | "cards" | "risks" | null>(null);
  const pack = p.packs?.[p.index];
  const close = () => setSheet(null);

  return (
    <div className={p.leaving ? "packs-screen leaving" : "packs-screen"}>
      <header className="topbar">
        <span className="wordmark">Card Margin</span>
        <nav className="links" aria-label="Sections">
          <button type="button" className="link-btn" onClick={() => setSheet("cards")}>
            Your Cards
          </button>
          <button type="button" className="link-btn" onClick={() => setSheet("risks")}>
            Risks
          </button>
        </nav>
        {p.walletButton}
      </header>
      {p.collect}

      <main className="packs-main">
        {p.packs === undefined && !p.packsError ? (
          <p className="packs-empty" aria-live="polite">
            Finding packs
          </p>
        ) : null}
        {p.packsError || (p.packs && p.packs.length === 0) ? (
          <div className="packs-empty">
            <p>No pack can be ripped right now. Try again in a moment.</p>
            <button type="button" className="btn secondary" onClick={p.onRetryPacks}>
              Look again
            </button>
          </div>
        ) : null}

        {p.packs && p.packs.length > 0 && pack ? (
          <>
            <PackCarousel packs={p.packs} index={p.index} onIndex={p.onIndex} leaving={p.leaving} />
            <div className="pack-info" key={pack.code}>
              <h1 className="pack-title">{pack.name}</h1>
              <p className="pack-facts">
                A common pull is worth {formatRange(commonRange(pack).from, commonRange(pack).to)}
                <span aria-hidden="true"> · </span>
                <span className="nowrap">Epic {formatOdds(epicOdds(pack))}</span>
              </p>
              {p.error ? (
                <p className="error" role="alert">
                  {p.error}
                </p>
              ) : null}
              <button
                type="button"
                className="btn primary rip"
                disabled={p.rip.disabled}
                onClick={() => p.rip.onRip(pack)}
              >
                {p.rip.label}
              </button>
              {p.rip.hint}
              <button type="button" className="link-btn inside" onClick={() => setSheet("details")}>
                What's inside
              </button>
            </div>
            {p.devnet}
          </>
        ) : null}
      </main>

      {p.connectDialog}
      <Dialog
        open={sheet === "details"}
        title={pack ? `${pack.name}: what's inside` : "What's inside"}
        onClose={close}
      >
        {pack ? <PackDetails pack={pack} /> : null}
      </Dialog>
      <Dialog open={sheet === "cards"} title="Your Cards" onClose={close}>
        {p.yours ?? <p className="muted">Connect a wallet to see your Cards.</p>}
      </Dialog>
      <Dialog open={sheet === "risks"} title="Risks" onClose={close}>
        <ul className="risks-list">
          {RISKS.map((risk) => (
            <li key={risk} className="tile">
              {risk}
            </li>
          ))}
        </ul>
      </Dialog>
    </div>
  );
}
