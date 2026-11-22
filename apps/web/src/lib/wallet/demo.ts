// The demo wallet: a throwaway devnet keypair made in the browser and kept in its local storage, so a judge with no
// Solana wallet can try the sandbox. Imported only behind a `NEXT_PUBLIC_NETWORK !== "mainnet"` check, so a mainnet build never contains it.
import {
  createKeyPairFromPrivateKeyBytes,
  getAddressFromPublicKey,
  getTransactionDecoder,
  getTransactionEncoder,
  partiallySignTransaction,
} from "@solana/kit";
import type { AppWallet } from "./types";

const KEY = "card-margin:demo-wallet";
export const DEMO_WALLET_NAME = "Demo wallet";

function storedSeed(): Uint8Array | undefined {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return undefined;
    const seed = JSON.parse(raw) as number[];
    return Array.isArray(seed) && seed.length === 32 ? Uint8Array.from(seed) : undefined;
  } catch {
    return undefined;
  }
}

export function hasDemoWallet(): boolean {
  return storedSeed() !== undefined;
}

/** Forget the demo wallet: its key is deleted from this browser and cannot be recovered. */
export function forgetDemoWallet(): void {
  try {
    localStorage.removeItem(KEY);
  } catch {
    // storage can be blocked
  }
}

/** Opens the demo wallet kept in this browser, making it first if there is none. */
export async function openDemoWallet(): Promise<AppWallet> {
  let seed = storedSeed();
  if (!seed) {
    seed = crypto.getRandomValues(new Uint8Array(32));
    try {
      localStorage.setItem(KEY, JSON.stringify(Array.from(seed)));
    } catch {
      // the wallet then lasts only until the page closes
    }
  }
  const keyPair = await createKeyPairFromPrivateKeyBytes(seed);
  const walletAddress = await getAddressFromPublicKey(keyPair.publicKey);
  return {
    name: DEMO_WALLET_NAME,
    address: walletAddress,
    async signTransaction(transaction) {
      const decoded = getTransactionDecoder().decode(transaction);
      const signed = await partiallySignTransaction([keyPair], decoded);
      return new Uint8Array(getTransactionEncoder().encode(signed));
    },
  };
}
