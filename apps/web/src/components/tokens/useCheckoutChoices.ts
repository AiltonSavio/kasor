"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useLayoutEffect, useMemo, useState } from "react";
import { shortAddress } from "@/lib/accountMenu";
import { CheckoutRefused, tokenCheckoutApi } from "@/lib/checkout/api";
import { checkoutError } from "@/lib/checkout/offer";
import { checkoutSaleAttempts, checkoutSecrets, checkoutSellFor } from "@/lib/checkout/secrets";
import { type SellFor, tokenSaleOffer } from "@/lib/checkout/sellFor";
import type { PublicSessionView } from "@/lib/checkout/session";
import { type JourneyScreen, journeyScreen } from "@/lib/checkout/tokenJourney";
import { browserPorts, walletVisit } from "@/lib/checkoutRun/ports";
import { canChoose, submitSale } from "@/lib/checkoutRun/run";
import { RESUMED } from "@/lib/checkoutRun/words";
import { NETWORK } from "@/lib/config";
import { buybackRead, cardInfoRead } from "@/lib/data/cards";
import {
  checkoutDepositRead,
  saleRouteRead,
  tokenCheckoutRead,
  tokenCheckoutSettling,
} from "@/lib/data/checkout";
import { SHOWN_FOR, walletChanged } from "@/lib/data/client";
import { signedAction } from "@/lib/data/community";
import { tokenPacksRead } from "@/lib/data/tokenPacks";
import { browserStore, recordSold, soldRecord } from "@/lib/history";
import { swapsOn } from "@/lib/tokenSwap";
import { useWallet } from "../WalletContext";
import { useCheckoutRun } from "./useCheckoutRun";

export const SWAPS = swapsOn(NETWORK);
export { NO_SECRET, QUOTE_EXPIRED, SWAP_NOT_LANDED } from "@/lib/checkoutRun/words";
export type Busy = "checking" | "selling" | "keeping" | "keeping-usdc" | "quoting" | "swapping";

/**
 * One token checkout after its Pack is paid: reads it, and keeps the Card, or sells it through the checkout and
 * swaps the USDC into the token. The Card's screen draws it; the payment side is `useTokenCheckout`'s, on the token
 * page.
 */
export function useCheckoutChoices({
  id,
  expected,
  pollOpened = false,
  readToken = true,
  offersSale = true,
}: {
  id: string | undefined;
  /** The destination this surface was opened for; an opened checkout for another is refused. Undefined: any. */
  expected?: string | null;
  /** Keep reading an opened checkout: its paid Pack may still be opening. */
  pollOpened?: boolean;
  /** Read the checkout's token here; false where the surface already reads it. */
  readToken?: boolean;
  /** The surface draws the Sell row; false where it only waits for the Card, so no swap route is asked. */
  offersSale?: boolean;
}) {
  const data = useQueryClient();
  const { wallet } = useWallet();
  const visit = useMemo(() => walletVisit(wallet), [wallet]);
  useLayoutEffect(() => visit.enter(), [visit]);
  const { connected, requireWallet, checkedWallet } = visit;
  const ports = useMemo(() => browserPorts(data, id, checkedWallet), [data, id, checkedWallet]);
  const { run, state } = useCheckoutRun(ports);
  const [otherBusy, setBusy] = useState<Busy>();
  const busy = state.busy ?? otherBusy;
  const [notice, setNotice] = useState<string>();

  const read = useQuery({
    ...tokenCheckoutRead(id),
    refetchInterval: (q) =>
      tokenCheckoutSettling(q.state.data) || (pollOpened && q.state.data?.state === "opened")
        ? SHOWN_FOR.checkoutSettling
        : false,
  });
  const session = offersSale ? state.session : read.data;
  const routeMismatch =
    session &&
    (session.kind !== "public" ||
      (expected !== undefined &&
        session.state === "opened" &&
        !session.confirming &&
        session.destination !== expected));
  const secret = ports.cache.secret();
  const card = session?.card;

  const deciding = canChoose(session);
  const ownership = useQuery({
    ...cardInfoRead(card?.address ?? "", session?.wallet),
    enabled: deciding && !!secret,
    staleTime: 0,
    refetchInterval: (q) => (q.state.data?.owner && !q.state.error ? false : SHOWN_FOR.checkoutSettling),
  });
  // Only an answer read since this screen opened, never a saved or preloaded copy. It stays drawn while it is asked
  // again (a tab return), and Sell reads ownership again before it signs.
  const [openedAt] = useState(Date.now);
  const owner = ownership.dataUpdatedAt > openedAt ? ownership.data?.owner : undefined;
  const held = deciding && owner === session.wallet;
  const previous = id && checkoutSaleAttempts.of(id);
  const saleNotice =
    deciding && secret
      ? !owner
        ? "Checking Card ownership…"
        : !held
          ? "This Card is no longer in this wallet. Check its latest transfer before continuing."
          : previous
            ? "Sale failed. The Card is still in your wallet."
            : undefined
      : undefined;

  useEffect(() => {
    if (session?.salePending) {
      checkoutSaleAttempts.keep(session.id, session.salePending);
      setNotice(undefined);
    }
    if (session?.state === "sold" || session?.state === "kept") checkoutSaleAttempts.forget(session.id);
  }, [session]);

  // Only the server's finalized receipt belongs in Your Cards, including after a reload.
  useEffect(() => {
    if (!session?.sale || !card || session.wallet !== wallet?.address) return;
    const store = browserStore();
    const prior = soldRecord(store, session.wallet, card.address);
    if (prior?.signature === session.sale.signature && prior.refund === session.sale.amount) return;
    recordSold(store, session.wallet, {
      card: card.address,
      name: card.name,
      imageUrl: card.imageUrl ?? undefined,
      at: prior?.signature === session.sale.signature ? prior.at : Date.now(),
      signature: session.sale.signature,
      refund: session.sale.amount,
    });
    void walletChanged(data, session.wallet);
  }, [session, card, wallet?.address, data]);

  const price = useQuery({
    ...buybackRead(card?.address ?? ""),
    enabled: !!card && (deciding || session?.state === "kept"),
    refetchInterval: (q) =>
      q.state.data === null || q.state.error || q.state.data?.available === false
        ? SHOWN_FOR.buybackWaiting
        : false,
  });
  const buyback = !price.isError && price.data?.available ? price.data.price : undefined;
  const priced = deciding ? buyback : undefined;
  const worth = useQuery({
    ...checkoutDepositRead(id ?? "", session?.destination ? priced : undefined),
    enabled: id !== undefined && session?.destination != null && priced !== undefined,
  });
  const worthHere = worth.data?.mint === session?.destination ? worth.data : undefined;
  const destination = session?.destination;
  const tokenQuery = useQuery({
    ...tokenPacksRead(destination ?? ""),
    // Where the surface keeps this read itself, the hook only watches it: a second reader would ask again.
    enabled: destination != null && readToken,
    refetchInterval: false,
  });
  const tokenRead = tokenQuery.data;
  /** The checkout's token, once read for the token it was opened for. */
  const token = destination != null && tokenRead?.token?.mint === destination ? tokenRead.token : undefined;
  const symbol = token?.symbol;
  // The swap is judged here, at the sale's own size: a token Kasor sells no Pack for is never asked.
  const routeAsked =
    offersSale &&
    SWAPS &&
    destination != null &&
    priced !== undefined &&
    token !== undefined &&
    tokenRead?.swapsLive === true;
  const route = useQuery({ ...saleRouteRead(destination ?? undefined, priced), enabled: routeAsked });
  const tokenSale = session
    ? tokenSaleOffer({
        destination: session.destination,
        swapsHere: swapsOn(NETWORK),
        route: token !== undefined && route.data ? BigInt(route.data) : undefined,
        symbol,
        image: token?.image,
        worth: worthHere,
      })
    : undefined;
  const answered = (q: { isFetched: boolean; isError: boolean }) => q.isFetched || q.isError;
  /** Whether `tokenSale` is final: its reads have answered, so its absence means none can be offered. */
  const tokenSaleSettled =
    session !== undefined &&
    (session.destination === null ||
      (answered(tokenQuery) &&
        answered(price) &&
        (priced === undefined || (answered(worth) && (!routeAsked || answered(route))))));
  /** What she chose on this device, kept for the receipt after a reload. */
  const kept = id ? checkoutSellFor.of(id) : undefined;
  const chosen: SellFor | undefined = state.pressed
    ? "token"
    : kept === "token" || kept === "usdc"
      ? kept
      : undefined;

  const put = (s: PublicSessionView) => data.setQueryData(tokenCheckoutRead(s.id).queryKey, s);
  const fail = (error: unknown) => {
    if (id && error instanceof CheckoutRefused && error.code === "WRONG_SECRET") {
      checkoutSecrets.forget(id);
      run.discardQuote();
      setNotice(RESUMED);
      return;
    }
    setNotice(error instanceof CheckoutRefused ? checkoutError(error) : (error as Error).message);
  };

  const forget = () => {
    run.dismiss();
    setNotice(undefined);
  };

  /** Resolves true once the checkout has recorded the Card as kept. */
  const keep = async (): Promise<boolean> => {
    if (!session || !secret || !connected() || session.wallet !== wallet?.address || busy || routeMismatch)
      return false;
    run.dismiss();
    setBusy("keeping");
    setNotice(undefined);
    return tokenCheckoutApi
      .keep(session.id, secret)
      .then((s) => {
        put(s);
        // A token checkout's kept Card can still be sold through it: this device keeps the secret for that.
        if (s.destination === null) checkoutSecrets.forget(s.id);
        void walletChanged(data, s.wallet);
        return s.state === "kept";
      })
      .catch((error: unknown) => {
        fail(error);
        return false;
      })
      .finally(() => setBusy(undefined));
  };

  const sell = async () => {
    if (
      !held ||
      !checkedWallet ||
      !secret ||
      session.wallet !== checkedWallet.address ||
      buyback === undefined ||
      busy ||
      routeMismatch
    )
      return;
    run.dismiss();
    checkoutSellFor.keep(session.id, "usdc");
    setBusy("selling");
    setNotice(undefined);
    try {
      await submitSale(ports, session, secret, buyback);
    } catch (error) {
      fail(error);
    } finally {
      setBusy(undefined);
      run.whenProceedsArrive(moves.keepUsdc);
      ports.cache.refresh();
      ports.cache.changed(checkedWallet.address);
    }
  };

  const moves = {
    sell: () => void sell(),
    sellForToken: () => {
      if (!held || !tokenSale || buyback === undefined || busy || routeMismatch) return;
      setNotice(undefined);
      void run.sell({ ...tokenSale, buyback });
    },
    quote: () => {
      setNotice(undefined);
      void run.quote();
    },
    swap: () => void run.swap(),
    keepUsdc: () => {
      if (!session || !secret) return;
      setBusy("keeping-usdc");
      setNotice(undefined);
      run.discardQuote();
      void tokenCheckoutApi
        .keepUsdc(session.id, secret)
        .then((kept) => {
          run.dismiss();
          put(kept);
        })
        .catch(fail)
        .finally(() => setBusy(undefined));
    },
  };

  const wrongWallet =
    session && (session.wallet !== wallet?.address || wallet?.isCurrent?.() === false)
      ? session.wallet
      : undefined;

  /** The connected wallet may resume this checkout here after signing a message with it. */
  const recover =
    session && wallet && !wrongWallet && !secret && (session.state !== "kept" || session.destination !== null)
      ? () =>
          void signedAction<{ secret: string }>(wallet, { action: "recover", id: session.id })
            .then((result) => {
              checkoutSecrets.keep(session.id, result.secret);
              run.discardQuote();
              setNotice(undefined);
            })
            .catch(fail)
      : undefined;

  const journey: JourneyScreen = journeyScreen({
    session,
    holdsSecret: secret !== undefined,
    cardHeld: held,
    swapsLive: swapsOn(NETWORK),
    buyback,
    failed: routeMismatch
      ? "This link does not match your checkout. Continue from Your Cards."
      : !session && read.error
        ? checkoutError(read.error)
        : undefined,
  });

  return {
    read,
    session,
    journey,
    state,
    token,
    /** Why a sale is never swapped into the checkout's token, when its mint says so. */
    creatorCan: token ? tokenRead?.creatorCan : undefined,
    tokenSale,
    tokenSaleSettled,

    /** Which Sell this device chose, also after a reload: the receipt says what she asked for. */
    chosen,
    requireWallet,
    checkedWallet,
    secret,
    deciding,
    saleUnavailable: price.data === null || price.data?.available === false || price.isError,
    busy,
    setBusy,
    notice,
    setNotice,
    saleNotice,
    wrongWallet,
    wrongWalletNotice: wrongWallet
      ? `This checkout is for the wallet ${shortAddress(wrongWallet)}. Connect it to go on.`
      : undefined,
    routeMismatch,
    put,
    fail,
    forget,
    recover,
    keep,

    moves,
  };
}
