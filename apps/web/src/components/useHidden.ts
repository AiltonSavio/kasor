"use client";

import { useSyncExternalStore } from "react";
import { NETWORK } from "@/lib/config";
import { type Hidden, hiddenFor, hiddenOn } from "@/lib/hidden";

const ON_NETWORK: Hidden[] = hiddenFor(NETWORK);
let read: Hidden[] | undefined;
const onPage = () => {
  // The page's list always holds the network's, so the same length means nothing more: keep the server's snapshot.
  const page = hiddenOn(NETWORK, document.documentElement);
  read ??= page.length > ON_NETWORK.length ? page : ON_NETWORK;
  return read;
};
const never = () => () => undefined;

/**
 * The choices this network and this visitor's country hide. The server's HTML leaves out the network's and holds the
 * country's, which CSS keeps unseen until this reads.
 */
export function useHidden(): Hidden[] {
  return useSyncExternalStore(never, onPage, () => ON_NETWORK);
}
