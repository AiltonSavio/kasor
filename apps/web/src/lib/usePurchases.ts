"use client";

// One reader of `GET /api/purchases` per wallet for the whole page (ticket 61): every second while a pack is unfinished,
// otherwise on load, on focus, every 15 s while the page is visible, and when another tab says something changed.
import { useEffect, useSyncExternalStore } from "react";
import { NETWORK } from "./config";
import { mergePurchases, type PurchaseList, unfinishedPurchase } from "./purchaseWords";

type Entry = {
  list: PurchaseList | undefined;
  listeners: Set<() => void>;
  timer?: ReturnType<typeof setTimeout>;
  users: number;
};
const entries = new Map<string, Entry>();
const CHANNEL = "kasor:purchases";
const BUSY_MS = 1000;
const IDLE_MS = 15_000;

const entryFor = (wallet: string): Entry => {
  let entry = entries.get(wallet);
  if (!entry) {
    entry = { list: undefined, listeners: new Set(), users: 0 };
    entries.set(wallet, entry);
  }
  return entry;
};

async function read(wallet: string): Promise<void> {
  const entry = entryFor(wallet);
  try {
    const res = await fetch(`/api/purchases?wallet=${wallet}&network=${NETWORK}`, { cache: "no-store" });
    // A server with no purchase file at all says so (503, pending "none"): nothing can be waiting, which is an answer.
    // A server that has one it cannot use says pending "unknown": then this does not know either, and says nothing.
    const body = (await res.json().catch(() => undefined)) as
      | (PurchaseList & { pending?: string })
      | undefined;
    const arrived: PurchaseList | undefined = res.ok
      ? body
      : res.status === 503 && body?.pending === "none" && !entry.list
        ? { network: NETWORK, wallet, seq: -1, purchases: [] }
        : undefined;
    if (arrived) {
      const merged = mergePurchases(entry.list, arrived, wallet, NETWORK);
      if (merged !== entry.list) {
        entry.list = merged;
        for (const listener of entry.listeners) listener();
      }
    }
  } catch {
    // the next read tries again; what is on screen stays
  }
}

function schedule(wallet: string) {
  const entry = entryFor(wallet);
  clearTimeout(entry.timer);
  if (entry.users === 0) return;
  // a pack still opening, or a Card whose delivery is not final yet: read every second until it settles
  const busy =
    entry.list?.purchases.some((p) => unfinishedPurchase(p) || (p.card !== undefined && !p.card.final)) ??
    false;
  entry.timer = setTimeout(
    () => {
      if (typeof document !== "undefined" && document.visibilityState === "hidden" && !busy)
        return schedule(wallet);
      void read(wallet).finally(() => schedule(wallet));
    },
    busy ? BUSY_MS : IDLE_MS,
  );
}

/** Reads the wallet's purchases now, in this tab and in the browser's other tabs: called when a rip starts or ends. */
export function refreshPurchases(wallet: string): void {
  void read(wallet).finally(() => schedule(wallet));
  try {
    const channel = new BroadcastChannel(CHANNEL);
    channel.postMessage(wallet);
    channel.close();
  } catch {
    // no BroadcastChannel: the other tabs read on their own clock
  }
}

/**
 * What the server knows about this wallet's paid packs. `purchases` is undefined until the first answer: a screen must
 * not invite a Rip, or claim a pack is opening, before it knows.
 */
export function usePurchases(wallet: string | undefined) {
  useEffect(() => {
    if (!wallet) return;
    const entry = entryFor(wallet);
    entry.users++;
    void read(wallet).finally(() => schedule(wallet));
    const again = () => void read(wallet).finally(() => schedule(wallet));
    window.addEventListener("focus", again);
    let channel: BroadcastChannel | undefined;
    try {
      channel = new BroadcastChannel(CHANNEL);
      channel.onmessage = (event) => {
        if (event.data === wallet) again();
      };
    } catch {
      channel = undefined;
    }
    return () => {
      entry.users--;
      window.removeEventListener("focus", again);
      channel?.close();
      if (entry.users === 0) clearTimeout(entry.timer);
    };
  }, [wallet]);

  const list = useSyncExternalStore(
    (onChange) => {
      if (!wallet) return () => undefined;
      const entry = entryFor(wallet);
      entry.listeners.add(onChange);
      return () => entry.listeners.delete(onChange);
    },
    () => (wallet ? entries.get(wallet)?.list : undefined),
    () => undefined,
  );
  return { purchases: list?.purchases };
}
