"use client";

import { useSyncExternalStore } from "react";
import { type Hidden, hiddenFor, hiddenOn } from "@/lib/hidden";
import { useShownNetwork } from "./useNav";

function snapshots(network: import("@/lib/config").Network) {
  const onNetwork = hiddenFor(network);
  let read: Hidden[] | undefined;
  const onPage = () => {
    // The page's list always holds the network's, so the same length means nothing more: keep the server's snapshot.
    const page = hiddenOn(network, document.documentElement);
    read ??= page.length > onNetwork.length ? page : onNetwork;
    return read;
  };
  return { onPage, onServer: () => onNetwork };
}
const byNetwork = { devnet: snapshots("devnet"), mainnet: snapshots("mainnet") };
const never = () => () => undefined;

/**
 * The choices this network and this visitor's country hide. The server's HTML leaves out the network's and holds the
 * country's, which CSS keeps unseen until this reads.
 */
export function useHidden(): Hidden[] {
  const { onPage, onServer } = byNetwork[useShownNetwork()];
  return useSyncExternalStore(never, onPage, onServer);
}
