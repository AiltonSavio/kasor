import type { Address } from "@solana/kit";

export interface AppWallet {
  readonly name: string;
  readonly address: Address;
  /** A standard wallet may change accounts or networks between approvals. */
  isCurrent?: () => boolean;
  signTransaction(transaction: Uint8Array): Promise<Uint8Array>;
  disconnect?: () => Promise<void>;
}
