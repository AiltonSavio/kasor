"use client";

import Link from "next/link";
import { useMemo } from "react";
import { pillAction, shortAddress } from "@/lib/accountMenu";
import { CARDS, HOME } from "@/lib/routes";
import { useWallet } from "./WalletContext";

/** The header every screen shares: the name, Your Cards, and the wallet button. */
export function SiteHeader() {
  const { wallet, openConnect, openAccount } = useWallet();
  const short = useMemo(() => (wallet ? shortAddress(wallet.address) : ""), [wallet]);
  return (
    <header className="topbar site-header">
      <Link href={HOME} className="wordmark">
        Card Margin
      </Link>
      <nav className="links" aria-label="Sections">
        <Link href={CARDS} className="link-btn">
          Your Cards
        </Link>
      </nav>
      {pillAction(wallet) === "account" && wallet ? (
        <button
          type="button"
          className="pill"
          onClick={openAccount}
          aria-haspopup="dialog"
          aria-label={`Account ${short}`}
        >
          {short}
        </button>
      ) : (
        <button type="button" className="pill" onClick={openConnect} aria-haspopup="dialog">
          Connect wallet
        </button>
      )}
    </header>
  );
}
