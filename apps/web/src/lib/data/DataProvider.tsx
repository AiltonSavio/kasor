"use client";

import { focusManager, QueryClientProvider, useQueryClient } from "@tanstack/react-query";
import { type ReactNode, useEffect, useLayoutEffect, useRef, useState } from "react";
import { useWallet } from "@/components/WalletContext";
import { rememberedWalletAddress } from "../walletHint";
import { newDataClient, walletChanged } from "./client";
import { restoreSavedVisit, SAVED_VERSION, saveVisit } from "./savedVisit";

/** How long the cache stays quiet before what changed is saved; leaving the page saves at once. */
const SAVE_AFTER_MS = 2000;

/** The page's one data cache. It sits above the wallet, so the wallet's own reads go through it too. */
export function DataProvider({ children }: { children: ReactNode }) {
  const [client] = useState(newDataClient);
  // The last visit goes in once the page has taken over the server's markup, never into it, and before any screen asks.
  useLayoutEffect(() => {
    try {
      restoreSavedVisit(client, localStorage, { version: SAVED_VERSION, owner: rememberedWalletAddress() });
    } catch {}
  }, [client]);
  // A Player coming back to the window, not only to the tab, finds stale reads refreshed.
  useEffect(
    () =>
      focusManager.setEventListener((focused) => {
        const back = () => focused();
        window.addEventListener("visibilitychange", back);
        window.addEventListener("focus", back);
        return () => {
          window.removeEventListener("visibilitychange", back);
          window.removeEventListener("focus", back);
        };
      }),
    [],
  );
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

/**
 * Turns the wallet's "funds moved" signal (`notifyFunded`, and every transaction this page confirms) into a refresh of
 * every read of that wallet. Mounted once, inside the wallet.
 */
export function RefreshWalletReads() {
  const { wallet, fundedTick } = useWallet();
  const client = useQueryClient();
  const seen = useRef(fundedTick);
  useEffect(() => {
    if (seen.current === fundedTick) return;
    seen.current = fundedTick;
    if (wallet) void walletChanged(client, wallet.address);
  }, [fundedTick, wallet, client]);
  return null;
}

/**
 * Saves the visit on the device for the next one (`savedVisit.ts`): a moment after a read lands, and when the page is
 * left. The wallet's part follows the wallet: the remembered one while it comes back, none after Disconnect, and a newly
 * chosen wallet's copy replaces the last one's at once. Mounted once, inside the wallet.
 */
export function SaveVisit() {
  const { wallet, restoring } = useWallet();
  const client = useQueryClient();
  useEffect(() => {
    let store: Storage;
    try {
      store = localStorage;
    } catch {
      return;
    }
    const owner = wallet?.address ?? (restoring ? rememberedWalletAddress() : undefined);
    const save = () => saveVisit(client, store, { version: SAVED_VERSION, owner });
    save();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const stop = client.getQueryCache().subscribe((event) => {
      if (event.type !== "updated" || event.action.type !== "success") return;
      clearTimeout(timer);
      timer = setTimeout(save, SAVE_AFTER_MS);
    });
    const hidden = () => document.visibilityState === "hidden" && save();
    window.addEventListener("pagehide", save);
    document.addEventListener("visibilitychange", hidden);
    return () => {
      stop();
      clearTimeout(timer);
      window.removeEventListener("pagehide", save);
      document.removeEventListener("visibilitychange", hidden);
    };
  }, [wallet, restoring, client]);
  return null;
}
