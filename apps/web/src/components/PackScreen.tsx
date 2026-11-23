"use client";

import type { ReactNode } from "react";
import { commonRange, epicOdds, formatOdds, formatRange, type Pack } from "@/lib/packs";
import { PackCarousel } from "./PackCarousel";
import { SiteHeader } from "./SiteHeader";
import { WhatsInside } from "./WhatsInside";

export type PackScreenProps = {
  packs: Pack[] | undefined;
  packsError: boolean;
  onRetryPacks: () => void;
  index: number;
  onIndex: (next: number) => void;
  /** A tap on the centre pack: open its own screen. */
  onOpen: (pack: Pack) => void;
  /** "Your share is ready", above the carousel. */
  collect: ReactNode;
  /** The rip button's state. */
  rip: { label: string; disabled: boolean; hint?: ReactNode; onRip: (pack: Pack) => void };
  /** The devnet strip under the button: balance, starter funds, the demo wallet note. */
  devnet: ReactNode;
  error?: string;
  leaving: boolean;
};

/** The first screen: a pack to choose and rip. No cards, no landing text. */
export function PackScreen(p: PackScreenProps) {
  const pack = p.packs?.[p.index];

  return (
    <div className={p.leaving ? "packs-screen leaving" : "packs-screen"}>
      <SiteHeader />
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
            <PackCarousel
              packs={p.packs}
              index={p.index}
              onIndex={p.onIndex}
              onOpen={(i) => p.packs?.[i] && p.onOpen(p.packs[i])}
              leaving={p.leaving}
            />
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
            </div>
            <WhatsInside pack={pack} />
            {p.devnet}
          </>
        ) : null}
      </main>
    </div>
  );
}
