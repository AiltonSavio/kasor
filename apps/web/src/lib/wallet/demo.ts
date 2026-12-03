import {
  createKeyPairFromPrivateKeyBytes,
  getAddressFromPublicKey,
  getTransactionDecoder,
  getTransactionEncoder,
  partiallySignTransaction,
} from "@solana/kit";
import { DEMO_WALLET_NAME } from "./names";
import type { AppWallet } from "./types";

const KEY = "kasor:demo-wallet";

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

export function forgetDemoWallet(): void {
  try {
    localStorage.removeItem(KEY);
  } catch {}
}

export async function openDemoWallet(): Promise<AppWallet> {
  let seed = storedSeed();
  if (!seed) {
    seed = crypto.getRandomValues(new Uint8Array(32));
    try {
      localStorage.setItem(KEY, JSON.stringify(Array.from(seed)));
    } catch {}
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
