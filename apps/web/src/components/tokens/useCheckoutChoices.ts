"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useLayoutEffect, useMemo, useState } from "react";
import { browserPorts, walletVisit } from "@/lib/checkoutRun/ports";
import { canChoose } from "@/lib/checkoutRun/run";
import { buybackRead, cardInfoRead } from "@/lib/data/cards";
import {
  checkoutDepositRead,
  saleRouteRead,
  sessionInterval,
  tokenCheckoutRead,
  tokenCheckoutSettling,
} from "@/lib/data/checkout";
import { SHOWN_FOR } from "@/lib/data/client";
import { tokenPacksRead } from "@/lib/data/tokenPacks";
import { useWallet } from "../WalletContext";
import { useCheckoutRun } from "./useCheckoutRun";

/** Both surfaces subscribe to the same run and to its cached reads. */
export function useCheckoutChoices({
  id: initial,
  offersSale = true,
}: {
  id: string | undefined;
  offersSale?: boolean;
}) {
  const data = useQueryClient();
  const { wallet } = useWallet();
  const visit = useMemo(() => walletVisit(wallet), [wallet]);
  useLayoutEffect(() => visit.enter(), [visit]);
  const { checkedWallet, requireWallet } = visit;
  const saleWallet = offersSale ? checkedWallet : undefined;
  const ports = useMemo(() => browserPorts(data, initial, saleWallet), [data, initial, saleWallet]);
  const { run, state } = useCheckoutRun(ports);
  const id = ports.cache.id();
  const { session } = state;
  const read = useQuery({
    ...tokenCheckoutRead(id),
    refetchInterval: (q) =>
      !state.waitTimedOut &&
      sessionInterval(
        tokenCheckoutSettling(q.state.data, {
          error: q.state.error,
          waitTimedOut: state.waitTimedOut,
          stillOpening: state.stillOpening,
        }),
        q.state.fetchFailureReason ?? q.state.error,
      ),
  });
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
  const destination = session?.destination;
  const tokenQuery = useQuery({
    ...tokenPacksRead(destination ?? ""),
    // Where the surface keeps this read itself, the hook only watches it: a second reader would ask again.
    enabled: destination != null && offersSale,
    refetchInterval: false,
  });
  const tokenRead = tokenQuery.data;
  /** The checkout's token, once read for the token it was opened for. */
  const token = destination != null && tokenRead?.token?.mint === destination ? tokenRead.token : undefined;
  // The swap is judged here, at the sale's own size: a token Kasor sells no Pack for is never asked.
  const routeAsked =
    offersSale &&
    ports.swapsLive &&
    destination != null &&
    priced !== undefined &&
    token !== undefined &&
    tokenRead?.swapsLive === true;
  const route = useQuery({ ...saleRouteRead(destination ?? undefined, priced), enabled: routeAsked });
  const answered = (q: { isFetched: boolean; isError: boolean }) => q.isFetched || q.isError;
  /** Whether `tokenSale` is final: its reads have answered, so its absence means none can be offered. */
  const tokenSaleSettled =
    session !== undefined &&
    (session.destination === null ||
      (answered(tokenQuery) &&
        answered(price) &&
        (priced === undefined || (answered(worth) && (!routeAsked || answered(route))))));
  return {
    run,
    windowEnd: price.data?.available ? price.data.expiresAt?.getTime() : undefined,
    id,
    read,
    session,
    checkedWallet,
    requireWallet,
    swapsLive: ports.swapsLive,
    card: (card: string, finding: boolean) =>
      run.card({
        card,
        finding,
        wallet: wallet?.address,
        disconnected: wallet?.isCurrent?.() === false,
        owner,
        buyback,
        worth: worth.data,
        tokenRead,
        route: route.data,
        settled: tokenSaleSettled,
        error: read.error,
      }),
  };
}
