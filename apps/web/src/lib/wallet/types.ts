import type { Address } from "@solana/kit";

export interface AppWallet {
  readonly name: string;
  readonly address: Address;
  /** A standard wallet may change accounts or networks between approvals. */
  isCurrent?: () => boolean;
  /** Calls `listener` when the wallet's account or chain stops matching this one. */
  onLeave?: (listener: () => void) => () => void;
  signMessage?(message: Uint8Array): Promise<Uint8Array>;
  signTransaction(transaction: Uint8Array): Promise<Uint8Array>;
  disconnect?: () => Promise<void>;
}
