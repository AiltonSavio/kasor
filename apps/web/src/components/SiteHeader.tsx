"use client";

import Link from "next/link";
import type { ReactNode } from "react";
import { headerHasCards, pillAction } from "@/lib/accountMenu";
import { CARDS, HOME } from "@/lib/routes";
import { AccountMenu } from "./AccountMenu";
import { useWallet } from "./WalletContext";

/** The header every screen shares: the name, Your Cards (once a wallet is connected, wide screens only; phones have it in the wallet menu), an optional action and the wallet button. */
export function SiteHeader({ action }: { action?: ReactNode } = {}) {
  const { wallet, openConnect } = useWallet();
  return (
    <header className="topbar site-header">
      <Link href={HOME} className="wordmark">
        Card Margin
      </Link>
      {headerHasCards(wallet) ? (
        <nav className="links" aria-label="Sections">
          <Link href={CARDS} className="link-btn">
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
