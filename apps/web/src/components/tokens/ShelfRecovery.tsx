"use client";

import type { Recovery } from "@/lib/checkoutRun/shelf";
import { walletPayments } from "@/lib/checkoutRun/walletPayments";
import { PACK_OPENING } from "@/lib/checkoutRun/words";
import { NETWORK } from "@/lib/config";
import { usePackList } from "@/lib/data/packs";
import { usePurchases } from "@/lib/data/purchases";
import { formatUsdc } from "@/lib/money";
import type { Pack } from "@/lib/packs";
import { categoryOf, packName } from "@/lib/packs";
import { purchaseNotice, stuckNotice } from "@/lib/purchaseWords";
import { Button } from "../Button";
import { ExplorerLink } from "../ExplorerLink";
import { InPlace } from "../InPlace";
import { useWallet } from "../WalletContext";

export type RecoveryWords = {
  name: string;
  price: string | undefined;
  text: string | undefined;
  signature: string | undefined;
  refund: boolean;
  check: (() => void) | undefined;
};

/** What the page says above its Packs about one payment: the checkout's own, or one from the wallet's record. */
export function recoveryWords(
  recovery: Recovery,
  packs: readonly Pack[] | undefined,
  now: number,
): RecoveryWords {
  const bought = recovery.purchase;
  const checkout = recovery.session;
  const paid = checkout?.pack;
  const code = bought ? (bought.packType ?? undefined) : (paid?.code ?? checkout?.confirming?.code);
  const listed = packs?.find((item) => item.code === code);
  const amount = paid?.price
    ? BigInt(paid.price)
    : bought && listed
      ? BigInt(Math.round(listed.price * 1e6))
      : undefined;
  const name =
    listed?.name ??
    (code
      ? packName({ code, category: categoryOf(code), price: Number(amount ?? 0n) / 1e6 })
      : "Pack payment");
  if (bought) {
    const said = purchaseNotice(bought, now);
    return {
      name,
      price: amount !== undefined ? formatUsdc(amount) : undefined,
      text: said?.text ?? PACK_OPENING,
      signature: said ? said.signature : bought.signature,
      refund: bought.resolution === "refunded",
      check: undefined,
    };
  }
  const stuck = checkout?.stuck && stuckNotice(checkout.stuck, paid?.signature ?? undefined, now);
  return {
    name,
    price: amount !== undefined ? formatUsdc(amount) : undefined,
    text: stuck?.text ?? recovery.words,
    signature: stuck ? stuck.signature : (paid?.signature ?? undefined),
    refund: checkout?.stuck?.kind === "refunded",
    check: recovery.check,
  };
}

/** One payment that needs the buyer's attention, above the Packs: what it paid for, where it stands, its transaction. */
export function RecoveryBlock({ recovery }: { recovery: RecoveryWords }) {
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
  const record = usePurchases(wallet?.address);
  const { packs } = usePackList();
  const now = Date.now();
  const payments = walletPayments(wallet?.address, record.purchases, now);
  if (wallet && record.failed)
    return (
      <section className="shelf-recovery" aria-label="Pack checkout">
        <InPlace because="screen" kind="warning">
          Kasor can't read your payments right now, so it can't tell whether one is still open.
        </InPlace>
        <Button onClick={record.retry}>Try again</Button>
      </section>
    );
  if (!payments.known) return null;
  return payments.unresolved.map((purchase) => (
    <RecoveryBlock key={purchase.id} recovery={recoveryWords({ purchase }, packs, now)} />
  ));
}
