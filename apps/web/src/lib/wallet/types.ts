import type { Address } from "@solana/kit";

/** What the app needs from a wallet: its address and a signature on a serialized transaction. */
export interface AppWallet {
  readonly name: string;
  readonly address: Address;
  /** Takes the wire bytes of a transaction and returns them with this wallet's signature added. */
  signTransaction(transaction: Uint8Array): Promise<Uint8Array>;
  /** Tells the wallet the app has let go of it, when the wallet wants to know (it may keep an approval otherwise). */
  disconnect?: () => Promise<void>;
}
