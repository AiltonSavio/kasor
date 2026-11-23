"use client";

import Link from "next/link";
import { useMemo } from "react";
import { CARDS, HOME } from "@/lib/routes";
import { useWallet } from "./WalletContext";

/** The header every screen shares: the name, Your Cards, and the wallet button. */
export function SiteHeader() {
  const { wallet, chooseWallet, openConnect } = useWallet();
  const short = useMemo(
    () => (wallet ? `${wallet.address.slice(0, 4)}…${wallet.address.slice(-4)}` : ""),
    [wallet],
  );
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
      {wallet ? (
        <button
          type="button"
          className="pill"
          onClick={() => chooseWallet(undefined)}
          aria-label={`Disconnect ${wallet.name}`}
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
