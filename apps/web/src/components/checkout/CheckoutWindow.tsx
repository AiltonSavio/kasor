"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { shortAddress } from "@/lib/accountMenu";
import type { BulkBuyback } from "@/lib/cards";
import { checkoutApi, reportSale } from "@/lib/checkout/api";
import { checkoutError, offeredPacks } from "@/lib/checkout/offer";
import type { CheckoutCard, WindowSession } from "@/lib/checkout/session";
import { announceOpened, outcomeOf, tellApp, type WindowContext } from "@/lib/checkout/tellApp";
import { NETWORK } from "@/lib/config";
import { buybackRead } from "@/lib/data/cards";
import { checkoutSessionRead, checkoutWaitingRead, sessionSettling } from "@/lib/data/checkout";
import { SHOWN_FOR, walletChanged } from "@/lib/data/client";
import { usePackList } from "@/lib/data/packs";
import { useUsdcBalance } from "@/lib/data/wallet";
import { PackStillOpening, ripPack, sellCard } from "@/lib/flow";
import { CHECKOUT } from "@/lib/routes";
import { useRip } from "../RipProvider";
import { useWallet } from "../WalletContext";
import { type CheckoutMoves, type CheckoutScreen, CheckoutView } from "./CheckoutView";

const NO_SESSION = "This checkout link names no session. Open it again from the app.";

/** Runs one checkout window: reads its session, rips with the site's own rip, sells or keeps, tells the app. */
export function CheckoutWindow() {
  const params = useSearchParams();
  const router = useRouter();
  const data = useQueryClient();
  const ripper = useRip();
  const { wallet, openConnect, starterOnItsWay } = useWallet();
  const { packs: onSale } = usePackList(undefined, { live: true });
  const { balance } = useUsdcBalance(wallet?.address);
  const ctx = useMemo<WindowContext>(
    () => ({
      mode: params.get("mode") === "redirect" ? "redirect" : "popup",
      nonce: params.get("nonce") ?? "",
    }),
    [params],
  );
  const [id, setId] = useState(() => params.get("session") ?? undefined);
  const [notice, setNotice] = useState<string>();
  const [stillOpening, setStillOpening] = useState(false);
  const [busy, setBusy] = useState<"selling" | "keeping">();
  const [saleError, setSaleError] = useState<string>();
  const [skipped, setSkipped] = useState(false);
  const announced = useRef<string>(undefined);

  const read = useQuery({
    ...checkoutSessionRead(id),
    refetchInterval: (query) =>
      sessionSettling(query.state.data, stillOpening) ? SHOWN_FOR.checkoutSettling : false,
  });
  const session = read.data;
  const failed = !id ? NO_SESSION : !session && read.error ? checkoutError(read.error) : undefined;
  const state = session?.state;
  const card = session?.card;

  const put = (s: WindowSession) => data.setQueryData(checkoutSessionRead(s.id).queryKey, s);
  /** Makes another session this window's: its address names it from now on. */
  const switchTo = useCallback(
    (next: string) => {
      setId(next);
      router.replace(
        `${CHECKOUT}?${new URLSearchParams({ session: next, mode: ctx.mode, nonce: ctx.nonce })}`,
      );
    },
    [ctx, router],
  );

  useEffect(() => {
    if (!session || announced.current === session.id) return;
    announced.current = session.id;
    announceOpened(ctx, session.id, session.returnUrl);
  }, [ctx, session]);

  const continuedIn = state === "abandoned" ? session?.continuedIn : undefined;
  useEffect(() => {
    if (continuedIn) switchTo(continuedIn);
  }, [continuedIn, switchTo]);

  const price = useQuery({
    ...buybackRead(card?.address ?? ""),
    enabled: state === "revealed" && card !== undefined,
    refetchInterval: (query) => (query.state.data?.available === false ? SHOWN_FOR.buybackWaiting : false),
  });
  const buyback = price.data?.available ? price.data.price : undefined;

  // A returning Player is offered the pack an earlier checkout of this app sold them, before a new one.
  const waiting = useQuery({
    ...checkoutWaitingRead(id ?? "", wallet?.address ?? ""),
    enabled: state === "opened" && id !== undefined && wallet !== undefined,
  });
  const offer = waiting.data?.[0];

  const offered = useMemo(() => offeredPacks(session?.packs ?? [], onSale ?? []), [session?.packs, onSale]);

  const on: CheckoutMoves = {
    back: () => tellApp(ctx, outcomeOf(session, failed), session?.returnUrl),
    connect: openConnect,
    pay: (code) => {
      const pack = onSale?.find((p) => p.code === code);
      if (!session || !pack) return;
      if (!wallet) return openConnect();
      setNotice(undefined);
      const rip = ripper.begin(pack, { walletName: wallet.name, stayOnPage: true });
      void ripPack(wallet, pack, rip.setStage, { onCard: (c) => rip.expect(c), checkout: session.id })
        .then(async (reveal) => {
          const priced: BulkBuyback = {
            available: true,
            price: reveal.buyback,
            expiresAt: reveal.buybackEndsAt,
          };
          data.setQueryData(buybackRead(reveal.card.address).queryKey, priced);
          const shown: CheckoutCard = {
            address: reveal.card.address,
            name: reveal.card.name,
            imageUrl: reveal.card.imageUrl ?? null,
          };
          const fresh = await data
            .fetchQuery({ ...checkoutSessionRead(session.id), staleTime: 0 })
            .catch(() => undefined);
          put(
            fresh?.state === "revealed"
              ? fresh
              : { ...session, state: "revealed", card: shown, wallet: wallet.address },
          );
          rip.deliver(reveal, () => undefined);
        })
        .catch((error: unknown) => {
          rip.fail();
          if (error instanceof PackStillOpening) setStillOpening(true);
          else setNotice(checkoutError(error));
        })
        .finally(() => void walletChanged(data, wallet.address));
    },
    sell: () => {
      if (!session?.card || !wallet) return;
      if (session.wallet && session.wallet !== wallet.address) {
        setSaleError(
          `This Card is in the wallet ${shortAddress(session.wallet)}. Connect that wallet to sell it.`,
        );
        return;
      }
      const sessionId = session.id;
      setBusy("selling");
      setSaleError(undefined);
      void sellCard(wallet, session.card.address, buyback, (signature) => {
        void checkoutApi.sold(sessionId, signature).catch(() => undefined);
      })
        .then(({ signature }) => reportSale(sessionId, signature))
        .then(put)
        .catch((error: unknown) => setSaleError(checkoutError(error)))
        .finally(() => {
          setBusy(undefined);
          void walletChanged(data, wallet.address);
        });
    },
    keep: () => {
      if (!session) return;
      setBusy("keeping");
      setSaleError(undefined);
      void checkoutApi
        .keep(session.id)
        .then(put)
        .catch((error: unknown) => setSaleError(checkoutError(error)))
        .finally(() => setBusy(undefined));
    },
    continueWaiting: () => {
      if (!session || !offer) return;
      void checkoutApi
        .continueInto(session.id, offer.id)
        .then(put)
        .then(() => switchTo(offer.id))
        .catch((error: unknown) => setNotice(checkoutError(error)));
    },
    skipWaiting: () => setSkipped(true),
    done: () => tellApp(ctx, outcomeOf(session), session?.returnUrl),
  };

  const screen = ((): CheckoutScreen => {
    if (failed) return { kind: "failed", message: failed };
    if (!session) return { kind: "loading" };
    switch (session.state) {
      case "sold":
        return card && session.sale
          ? { kind: "sold", card, amount: BigInt(session.sale.amount) }
          : { kind: "loading" };
      case "kept":
        return card ? { kind: "kept", card } : { kind: "loading" };
      case "abandoned":
        return session.continuedIn
          ? { kind: "loading" }
          : { kind: "failed", message: `This checkout timed out. Open it again from ${session.app.name}.` };
      case "revealed":
        return card
          ? {
              kind: "reveal",
              card,
              buyback,
              alwaysSell: session.alwaysSell,
              busy,
              error: saleError ?? (price.error ? checkoutError(price.error) : undefined),
            }
          : { kind: "loading" };
      case "paid":
        return {
          kind: "opening",
          message: "Your pack is paid for and opening. Your Card shows here in a moment.",
        };
      case "opened":
        if (offer && !skipped) return { kind: "waiting", card: offer.card };
        if (stillOpening)
          return {
            kind: "opening",
            message: "Your pack is still opening. Your Card shows here once it lands.",
          };
        return {
          kind: "packs",
          packs: offered,
          wallet: wallet ? { name: wallet.name, balance, adding: starterOnItsWay } : undefined,
          error: notice,
        };
    }
  })();

  return <CheckoutView app={session?.app} screen={screen} network={NETWORK} on={on} />;
}
