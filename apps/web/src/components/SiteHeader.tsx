"use client";

import Link from "next/link";
import type { ReactNode } from "react";
import { headerHasCards, pillAction } from "@/lib/accountMenu";
import { PRODUCT_NAME } from "@/lib/brand";
import { cardsIcon } from "@/lib/cardsIcon";
import { CARDS, HOME } from "@/lib/routes";
import { AccountMenu } from "./AccountMenu";
import { Button, buttonClass } from "./Button";
import { IconSvg } from "./CategoryGlyph";
import { Seal } from "./Seal";
import { useWallet } from "./WalletContext";

/** The header every screen shares: the name, Your Cards (once a wallet is connected, on every screen size), an optional action and the wallet button. */
export function SiteHeader({ action }: { action?: ReactNode } = {}) {
  const { wallet, restoring, openConnect } = useWallet();
  // Until the app knows whether a remembered wallet comes back, the two controls are held. The page knows before the app
  // does (`headerHintScript`), so the held controls are drawn as what they become and nothing changes when the app starts.
  const holding = restoring && !wallet;
  return (
    <header className="topbar site-header">
      <Link href={HOME} className="wordmark">
        <Seal className="wordmark-seal" />
        {PRODUCT_NAME}
      </Link>
      {holding ? (
        <span className="links" aria-hidden="true">
          <span className={buttonClass({ size: "chip", className: "header-cards header-hold" })}>
            <IconSvg className="header-cards-icon" size={16} id="slab" shapes={cardsIcon()} />
            Your Cards
          </span>
        </span>
      ) : headerHasCards(wallet) ? (
        <nav className="links" aria-label="Sections">
          <Button href={CARDS} size="chip" className="header-cards">
            <IconSvg className="header-cards-icon" size={16} id="slab" shapes={cardsIcon()} />
            Your Cards
          </Button>
        </nav>
      ) : (
        <span className="links" />
      )}
      {action}
      {holding ? (
        <span className={buttonClass({ size: "chip", className: "header-hold" })} aria-hidden="true" />
      ) : pillAction(wallet) === "account" && wallet ? (
        <AccountMenu address={wallet.address} />
      ) : (
        <Button size="chip" onClick={openConnect} aria-haspopup="dialog">
          Connect wallet
        </Button>
      )}
    </header>
  );
}
