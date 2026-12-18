"use client";

import { useQuery } from "@tanstack/react-query";
import { walletHold } from "@/lib/checkoutRun/walletHold";
import { NETWORK } from "@/lib/config";
import { usePackList } from "@/lib/data/packs";
import { purchasesRead } from "@/lib/data/purchases";
import { Button } from "../Button";
import { ExplorerLink } from "../ExplorerLink";
import { InPlace } from "../InPlace";
import { useWallet } from "../WalletContext";
import { recoveryWords } from "./useTokenCheckout";

/** One payment that needs the buyer's attention, above the Packs: what it paid for, where it stands, its transaction. */
export function RecoveryBlock({ recovery }: { recovery: ReturnType<typeof recoveryWords> }) {
  return (
    <section className="shelf-recovery" aria-label="Pack checkout">
      <strong>
        {recovery.name}
        {recovery.price && ` · ${recovery.price}`}
      </strong>
      {recovery.refund ? (
        <p role="status">{recovery.text}</p>
      ) : (
        <InPlace because="disabled" kind="warning">
          {recovery.text}
        </InPlace>
      )}
      <ExplorerLink
        signature={recovery.signature}
        network={NETWORK === "mainnet" ? "mainnet" : "devnet"}
        what={recovery.refund ? "refund" : "payment"}
      />
      {recovery.check && <Button onClick={recovery.check}>Check Pack</Button>}
    </section>
  );
}

/**
 * The connected wallet's unresolved payments, from its own purchase record, for a token page that cannot show its
 * shelf: a token that cannot be read must not hide a Pack that was paid for.
 */
export function WalletRecovery() {
  const { wallet } = useWallet();
  const record = useQuery(purchasesRead(wallet?.address));
  const { packs } = usePackList();
  const hold = walletHold(wallet?.address, record.data?.purchases, Date.now());
  if (!hold.known) return null;
  return hold.unresolved.map((purchase) => (
    <RecoveryBlock key={purchase.id} recovery={recoveryWords({ purchase }, packs, Date.now())} />
  ));
}
