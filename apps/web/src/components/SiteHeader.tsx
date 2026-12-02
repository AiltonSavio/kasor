"use client";

import Link from "next/link";
import type { ReactNode } from "react";
import { pillAction } from "@/lib/accountMenu";
import { PRODUCT_NAME } from "@/lib/brand";
import { HOME } from "@/lib/routes";
import { AccountMenu } from "./AccountMenu";
import { Button, buttonClass } from "./Button";
import { HeaderLinks } from "./Navigation";
import { Seal } from "./Seal";
import { useWallet } from "./WalletContext";

/**
 * The header every screen shares: the name, the navigation's links (on a wide screen; a phone has the tab bar), an optional
 * action and the wallet button.
 */
export function SiteHeader({ action }: { action?: ReactNode } = {}) {
  const { wallet, restoring, openConnect } = useWallet();
  // Until the app knows whether a remembered wallet comes back, the wallet button is held. The page knows before the app
  // does (`headerHintScript`), so the held button is drawn as what it becomes and nothing changes when the app starts.
  const holding = restoring && !wallet;
  return (
    <header className="topbar site-header">
      <Link href={HOME} className="wordmark">
        <Seal className="wordmark-seal" />
        {PRODUCT_NAME}
      </Link>
      <HeaderLinks />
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
