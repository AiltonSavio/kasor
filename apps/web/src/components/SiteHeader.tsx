"use client";

import Link from "next/link";
import type { ReactNode } from "react";
import { headerHasCards, pillAction } from "@/lib/accountMenu";
import { PRODUCT_NAME } from "@/lib/brand";
import { CARDS_ICONS, cardsIconOption } from "@/lib/cardsIcon";
import { CARDS, HOME } from "@/lib/routes";
import { AccountMenu } from "./AccountMenu";
import { IconSvg } from "./CategoryGlyph";
import { Seal } from "./Seal";
import { useWallet } from "./WalletContext";

/** The header every screen shares: the name, Your Cards (once a wallet is connected, on every screen size), an optional action and the wallet button. */
export function SiteHeader({ action }: { action?: ReactNode } = {}) {
  const { wallet, openConnect } = useWallet();
  const cardsIcon = cardsIconOption();
  return (
    <header className="topbar site-header">
      <Link href={HOME} className="wordmark">
        <Seal className="wordmark-seal" />
        {PRODUCT_NAME}
      </Link>
      {headerHasCards(wallet) ? (
        <nav className="links" aria-label="Sections">
          <Link href={CARDS} className="header-cards">
            {cardsIcon ? (
              <IconSvg
                className="header-cards-icon"
                size={16}
                id={cardsIcon}
                shapes={CARDS_ICONS[cardsIcon]()}
              />
            ) : (
              <svg
                className="header-cards-icon"
                width="16"
                height="16"
                viewBox="0 0 24 24"
                fill="none"
                aria-hidden="true"
              >
                <rect x="4" y="5" width="11" height="15" rx="2" stroke="currentColor" strokeWidth="1.8" />
                <path
                  d="M18 7.5l1.2.4a2 2 0 0 1 1.3 2.5l-3 9a2 2 0 0 1-2.5 1.3"
                  stroke="currentColor"
                  strokeWidth="1.8"
                  strokeLinecap="round"
                />
              </svg>
            )}
            Your Cards
          </Link>
        </nav>
      ) : (
        <span className="links" />
      )}
      {action}
      {pillAction(wallet) === "account" && wallet ? (
        <AccountMenu address={wallet.address} />
      ) : (
        <button type="button" className="pill" onClick={openConnect} aria-haspopup="dialog">
          Connect wallet
        </button>
      )}
    </header>
  );
}
