"use client";

import { focusManager, queryOptions, skipToken, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import { NETWORK } from "../config";
import { mergePurchases, type PurchaseList, unfinishedPurchase } from "../purchaseWords";
import { SHOWN_FOR, walletRead } from "./client";

const CHANNEL = "kasor:purchases";
const busy = (list: PurchaseList | undefined) =>
  list?.purchases.some((p) => unfinishedPurchase(p) || (p.card !== undefined && !p.card.final)) ?? false;

/** A wallet's pack purchases. A reply older than the held list (a lower `seq`) leaves the held list as it is. */
export const purchasesRead = (wallet: string | undefined) =>
  queryOptions({
    queryKey: walletRead(wallet ?? "", "purchases"),
    queryFn: wallet
      ? async ({ client, queryKey }): Promise<PurchaseList> => {
          const held = client.getQueryData<PurchaseList>(queryKey);
          const res = await fetch(`/api/purchases?wallet=${wallet}&network=${NETWORK}`, {
            cache: "no-store",
          });
          const body = (await res.json().catch(() => undefined)) as
            | (PurchaseList & { pending?: string })
            | undefined;
          const arrived: PurchaseList | undefined = res.ok
            ? body
            : res.status === 503 && body?.pending === "none" && !held
              ? { network: NETWORK, wallet, seq: -1, purchases: [] }
              : undefined;
          const merged = arrived && mergePurchases(held, arrived, wallet, NETWORK);
          if (!merged) throw new Error(`purchases answered ${res.status}`);
          return merged;
        }
      : skipToken,
    // A purchase under way is asked about every second, even from a hidden tab; an idle list only while it is in view.
    refetchInterval: (query) =>
      busy(query.state.data)
        ? SHOWN_FOR.purchasesUnderWay
        : focusManager.isFocused()
          ? SHOWN_FOR.purchases
          : false,
    refetchIntervalInBackground: true,
  });

/** Asks every other tab to read this wallet's purchases again. */
export function askOtherTabsToReadPurchases(wallet: string) {
  try {
    const channel = new BroadcastChannel(CHANNEL);
    channel.postMessage(wallet);
    channel.close();
  } catch {
    // no BroadcastChannel: the other tabs read on their own clock
  }
}

export function usePurchases(wallet: string | undefined) {
  const client = useQueryClient();
  const read = useQuery(purchasesRead(wallet));
  useEffect(() => {
    if (!wallet) return;
    let channel: BroadcastChannel | undefined;
    try {
      channel = new BroadcastChannel(CHANNEL);
      channel.onmessage = (event) => {
        if (event.data === wallet)
          void client.invalidateQueries({ queryKey: purchasesRead(wallet).queryKey });
      };
    } catch {
      channel = undefined;
    }
    return () => channel?.close();
  }, [wallet, client]);
  return {
    purchases: read.data?.purchases,
    /** The list could not be read: what the wallet has paid for is not known. */
    failed: read.isError,
    retry: () => void read.refetch(),
    /** After a purchase starts or ends: this tab and the others read the list again now. */
    refresh: (of: string) => {
      void client.invalidateQueries({ queryKey: purchasesRead(of).queryKey });
      askOtherTabsToReadPurchases(of);
    },
  };
}
