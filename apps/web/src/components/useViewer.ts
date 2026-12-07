"use client";

import { isAddress } from "@solana/kit";
import { useSyncExternalStore } from "react";
import { WALLET_ADDRESS_KEY } from "@/lib/walletHint";
import { useWallet } from "./WalletContext";

const remembered = () => {
  try {
    const known = localStorage.getItem(WALLET_ADDRESS_KEY);
    return known && isAddress(known) ? known : undefined;
  } catch {
    return undefined;
  }
};
const noChange = () => () => {};

/**
 * Whose Cards to read: the connected wallet, or, while the remembered wallet is still coming back, the address it had.
 * Only for reading what anyone can read; anything signed waits for the wallet itself.
 */
export function useViewer(): string | undefined {
  const { wallet, restoring } = useWallet();
  const known = useSyncExternalStore(noChange, remembered, () => undefined);
  return wallet?.address ?? (restoring ? known : undefined);
}
