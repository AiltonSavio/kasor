"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { createElement, useLayoutEffect, useState, useSyncExternalStore } from "react";
import { destinationOf } from "@/lib/checkout/payment";
import { paymentPorts } from "@/lib/checkoutRun/paymentPorts";
import type { RipPayments } from "@/lib/checkoutRun/ripAttempt";
import { walletPayments } from "@/lib/checkoutRun/walletPayments";
import { checkoutInputRead } from "@/lib/data/checkout";
import { usePackList } from "@/lib/data/packs";
import { usePurchases } from "@/lib/data/purchases";
import { mintIdentityRead } from "@/lib/data/tokenPacks";
import { useUsdcBalance } from "@/lib/data/wallet";
import { oneApprovalOn } from "@/lib/packOneApproval";
import type { Published, Source } from "@/lib/tokenPack/community";
import { useRip } from "../RipProvider";
import { AttemptSheet } from "../TokenPaySheet";
import { useWallet } from "../WalletContext";
import { recoveryWords } from "./ShelfRecovery";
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
  // Read as the page opens: a press of Rip rewrites the address, and a `one-approval` link with it.
  const [oneApproval] = useState(() => oneApprovalOn());
  const { id, run, read, session, checkedWallet, requireWallet, swapsLive } = useCheckoutChoices({
    id: arrival,
    offersSale: false,
  });
  const heldElsewhere = useHeldElsewhere(id);
  // The wallet's own purchase record: what it has paid for and not received, whatever this address names.
  const record = usePurchases(wallet?.address);
  const now = Date.now();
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
      payments: walletPayments(wallet?.address, record.purchases, now),
      paymentsFailed: record.failed,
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
      retryPayments: record.retry,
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
        oneApproval: swapsLive && oneApproval,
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
  return {
    id,
    notice: shelf.notice,
    recoveries: shelf.recoveries.map((recovery) => recoveryWords(recovery, packList.packs, now)),
    pending: shelf.pending || !!attempt,
    rip: shelf.rip,
    blockedFor: shelf.blockedFor,
    actionFor: shelf.actionFor,
    ripButton: shelf.ripButton,
    tokenPaySheet,
  };
}
