"use client";

import { pillAction } from "@/lib/accountMenu";
import { PRODUCT_NAME } from "@/lib/brand";
import { useHasPages } from "@/lib/data/creatorPages";
import { HOME } from "@/lib/routes";
import { AccountMenu } from "./AccountMenu";
import { Button, buttonClass } from "./Button";
import { IntentLink } from "./IntentLink";
import { HeaderLinks } from "./Navigation";
import { Seal } from "./Seal";
import { useWallet } from "./WalletContext";

export function SiteHeader({ hideWallet = false }: { hideWallet?: boolean } = {}) {
  const { wallet, restoring, openConnect } = useWallet();
  const hasPages = useHasPages(hideWallet ? undefined : wallet?.address);
  const holding = restoring && !wallet;
  return (
    <header className="topbar site-header">
      <IntentLink href={HOME} className="wordmark">
        <Seal className="wordmark-seal" />
        {PRODUCT_NAME}
      </IntentLink>
      <HeaderLinks hasPages={hasPages} />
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
