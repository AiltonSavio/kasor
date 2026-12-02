"use client";

import Link from "next/link";
import { pillAction } from "@/lib/accountMenu";
import { PRODUCT_NAME } from "@/lib/brand";
import { HOME } from "@/lib/routes";
import { AccountMenu } from "./AccountMenu";
import { Button, buttonClass } from "./Button";
import { HeaderLinks } from "./Navigation";
import { Seal } from "./Seal";
import { useWallet } from "./WalletContext";

/** The shared header with the name, wide-screen navigation and wallet button. */
export function SiteHeader({ hideWallet = false }: { hideWallet?: boolean } = {}) {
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
      {hideWallet ? null : holding ? (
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
