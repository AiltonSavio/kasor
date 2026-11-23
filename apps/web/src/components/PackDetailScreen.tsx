"use client";

import Link from "next/link";
import type { ReactNode } from "react";
import { accentFor, commonRange, epicOdds, formatOdds, formatRange, type Pack } from "@/lib/packs";
import { HOME } from "@/lib/routes";
import { PackArt } from "./PackArt";
import { PackCards } from "./PackCards";
import { SiteHeader } from "./SiteHeader";
import { WhatsInside } from "./WhatsInside";

export type PackDetailProps = {
  pack: Pack | undefined;
  loading: boolean;
  rip: { label: string; disabled: boolean; hint?: ReactNode; onRip: (pack: Pack) => void };
  devnet: ReactNode;
  error?: string;
};

/** One pack on its own screen: back arrow, title, the large pack, what's inside, and the Rip button fixed below. */
export function PackDetailScreen({ pack, loading, rip, devnet, error }: PackDetailProps) {
  return (
    <div className="page pack-page">
      <SiteHeader />
      <div className="pack-page-bar">
        <Link href={HOME} className="back-arrow" aria-label="Back to the packs">
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <path d="M15 5l-7 7 7 7" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" />
          </svg>
        </Link>
      </div>
      {pack ? (
        <main className="pack-page-main">
          <h1 className="pack-title">{pack.name}</h1>
          <p className="pack-facts">
            A common pull is worth {formatRange(commonRange(pack).from, commonRange(pack).to)}
            <span aria-hidden="true"> · </span>
            <span className="nowrap">Epic {formatOdds(epicOdds(pack))}</span>
          </p>
          <div className="pack-page-art">
            <PackArt pack={pack} accent={accentFor(pack.price)} />
          </div>
          <WhatsInside pack={pack} />
          <PackCards code={pack.code} />
          {devnet}
          <div className="rip-spacer" />
          <div className="rip-bar">
            {error ? (
              <p className="error" role="alert">
                {error}
              </p>
            ) : null}
            {rip.hint}
            <button
              type="button"
              className="btn primary rip"
              disabled={rip.disabled}
              onClick={() => rip.onRip(pack)}
            >
              {rip.label}
            </button>
          </div>
        </main>
      ) : (
        <main className="pack-page-main">
          <p className="packs-empty" aria-live="polite">
            {loading ? "Finding the pack" : "This pack is not available right now."}
          </p>
          {loading ? null : (
            <Link href={HOME} className="btn secondary">
              Back to the packs
            </Link>
          )}
        </main>
      )}
    </div>
  );
}
