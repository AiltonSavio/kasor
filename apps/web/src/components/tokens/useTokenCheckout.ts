"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { createElement, useLayoutEffect, useState, useSyncExternalStore } from "react";
import { destinationOf } from "@/lib/checkout/payment";
import { paymentPorts } from "@/lib/checkoutRun/paymentPorts";
import type { RipPayments } from "@/lib/checkoutRun/ripAttempt";
import { checkoutInputRead } from "@/lib/data/checkout";
import { usePackList } from "@/lib/data/packs";
import { mintIdentityRead } from "@/lib/data/tokenPacks";
import { useUsdcBalance } from "@/lib/data/wallet";
import { formatUsdc } from "@/lib/money";
import { categoryOf, packName } from "@/lib/packs";
import { stuckNotice } from "@/lib/purchaseWords";
import type { Published, Source } from "@/lib/tokenPack/community";
import { useRip } from "../RipProvider";
import { AttemptSheet } from "../TokenPaySheet";
import { useWallet } from "../WalletContext";
import { useCheckoutChoices } from "./useCheckoutChoices";
import { useHeldElsewhere } from "./useHeldElsewhere";

const neverChanges = () => () => {};
/** Where the shelf keeps its checkout: the address that resumes it, and what a delivered Card does. */
export type CheckoutPlace = {
  resume: (id: string, card: string) => void;
  drop: () => void;
  /** Puts the opened checkout in the address, so a reload resumes the same Purchase. */
  resumeAt: (id: string) => void;
  /** Called once the Card is delivered, to go to the Card's screen; the rip's layer stays over the page meanwhile. */
  land: (id: string, card: string) => void;
  /** The pack the tear starts from. */
  from: () => HTMLElement | undefined;
  /** The carousel's own art, so the tear plays with the pouch and seal on screen. */
  art: { sealPath?: string; sealImage?: string; sealName?: string };
};

/**
 * One token checkout's payment on the token page's shelf: opens it on the first Rip and pays (in USDC or a token the
 * Player holds), or waits in place for a paid one from the address. The Card's screen takes it from there.
 */
export function useTokenCheckout({
  payments,
  mint: requestedMint,
  code: requestedCode,
  community,
  session: initialId,
  place,
}: {
  payments: RipPayments;
  mint: string;
  code: string;
  community?: { page: Published; source: Source };
  /** The checkout named in the address on arrival. */
  session?: string;
  place: CheckoutPlace;
}) {
  const data = useQueryClient();
  const ripper = useRip();
  const { wallet, openConnect, starterOnItsWay, starterRefusal } = useWallet();
  const packList = usePackList(undefined, { live: true });
  const { balance, failed: balanceFailed } = useUsdcBalance(wallet?.address);
  const hydrated = useSyncExternalStore(
    neverChanges,
    () => true,
    () => false,
  );
  const [arrival] = useState(initialId);
  const { id, run, read, session, checkedWallet, requireWallet, swapsLive } = useCheckoutChoices({
    id: arrival,
    offersSale: false,
  });
  const heldElsewhere = useHeldElsewhere(id);
  const input = useQuery({
    ...checkoutInputRead(id),
    enabled: swapsLive && !!id && session?.state === "opened",
  });
  const shelf = run.shelf(
    {
      mint: requestedMint,
      code: requestedCode,
      community: community && {
        page: community.page.id,
        revision: community.page.revision,
        source: community.source,
      },
      wallet: wallet?.address,
      balance,
      balanceFailed,
      starterOnItsWay,
      starterRefusal,
      packs: packList.packs,
      failed: packList.failed,
      hydrated,
      heldElsewhere,
      input: input.data,
      inputFailed: input.isError,
      loading: read.isFetching && !read.isFetchedAfterMount,
      error: read.failureReason ?? read.error,
    },
    {
      ...paymentPorts(data, checkedWallet),
      payments,
      connect: openConnect,
      requireWallet,
      /** Puts the opened checkout in the address, so a reload resumes the same Purchase. */
      resumeAt: place.resumeAt,
      drop: place.drop,
      resume: place.resume,
      show(due) {
        const attempt = payments.current();
        if (attempt) attempt.sheet = { due };
      },
      begin(pack, s, stage) {
        const rip = ripper.begin(pack, {
          ...place.art,
          stage,
          session: s.id,
          destination: s.destination ?? undefined,
          walletName: wallet?.name,
          stayOnPage: false,
          ...(!stage && { from: place.from() }),
        });
        return {
          ...rip,
          deliver: (reveal) => rip.deliver(reveal, () => place.land(s.id, reveal.card.address)),
        };
      },
    },
  );
  const identity = useQuery({ ...mintIdentityRead(shelf.mint), enabled: false }).data;
  const attempt = payments.current();
  const tokenPaySheet = attempt?.sheet
    ? createElement(AttemptSheet, {
        key: attempt.number,
        attempt,
        purpose: "pack",
        wallet: checkedWallet,
        swaps: swapsLive,
        rip: shelf.pay,
        checkout: {
          onlyMint: shelf.mint,
          outputSymbol: destinationOf(shelf.mint) ? identity?.symbol : undefined,
          check: shelf.check,
          send: shelf.send,
        },
      })
    : null;
  useLayoutEffect(() => {
    void shelf.sync();
  });
  const recovery = shelf.recovery;
  const held = recovery?.session;
  const paid = held?.pack;
  const code = paid?.code ?? held?.confirming?.code;
  const listed = packList.packs?.find((item) => item.code === code);
  const amount = paid?.price ? BigInt(paid.price) : undefined;
  const name =
    listed?.name ??
    (code
      ? packName({ code, category: categoryOf(code), price: Number(amount ?? 0n) / 1e6 })
      : "Pack payment");
  const stuck = held?.stuck && stuckNotice(held.stuck, paid?.signature ?? undefined, Date.now());
  return {
    id,
    notice: shelf.notice,
    recovery: recovery && {
      name,
      price: amount !== undefined ? formatUsdc(amount) : undefined,
      text: stuck?.text ?? recovery.words,
      signature: stuck ? stuck.signature : (paid?.signature ?? undefined),
      refund: held?.stuck?.kind === "refunded",
      check: recovery.check,
    },
    pending: shelf.pending || !!attempt,
    rip: shelf.rip,
    paymentBlocked: shelf.paymentBlocked,
    actionFor: shelf.actionFor,
    ripButton: shelf.ripButton,
    tokenPaySheet,
  };
}
