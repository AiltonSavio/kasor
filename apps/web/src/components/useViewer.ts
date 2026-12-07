"use client";

import { useSyncExternalStore } from "react";
import { rememberedWalletAddress } from "@/lib/walletHint";
import { useWallet } from "./WalletContext";

const noChange = () => () => {};

/**
 * Whose Cards to read: the connected wallet, or, while the remembered wallet is still coming back, the address it had.
 * Only for reading what anyone can read; anything signed waits for the wallet itself.
 */
export function useViewer(): string | undefined {
  const { wallet, restoring } = useWallet();
  const known = useSyncExternalStore(noChange, rememberedWalletAddress, () => undefined);
  return wallet?.address ?? (restoring ? known : undefined);
}
