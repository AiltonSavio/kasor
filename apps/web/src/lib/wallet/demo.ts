import { isAddress } from "@solana/kit";
import { DEMO_WALLET_NAME } from "./names";
import type { AppWallet } from "./types";

const KEY = "kasor:demo-wallet";
/** The address beside the seed, so reconnecting needs no key code. */
const ADDRESS_KEY = "kasor:demo-wallet-address";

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

function keep(key: string, value: string) {
  try {
    localStorage.setItem(key, value);
  } catch {}
}

export function hasDemoWallet(): boolean {
  return storedSeed() !== undefined;
}

export function forgetDemoWallet(): void {
  try {
    localStorage.removeItem(KEY);
    localStorage.removeItem(ADDRESS_KEY);
  } catch {}
}

export async function openDemoWallet(): Promise<AppWallet> {
  let seed = storedSeed();
  const kept = seed ? localStorage.getItem(ADDRESS_KEY) : null;
  let walletAddress = kept !== null && isAddress(kept) ? kept : undefined;
  if (!seed) {
    seed = crypto.getRandomValues(new Uint8Array(32));
    keep(KEY, JSON.stringify(Array.from(seed)));
  }
  if (!walletAddress) {
    walletAddress = await (await import("./demoSign")).demoAddress(seed);
    keep(ADDRESS_KEY, walletAddress);
  }
  const key = seed;
  const address = walletAddress;
  return {
    name: DEMO_WALLET_NAME,
    address,
    async signMessage(message) {
      const { signDemoMessage } = await import("./demoSign");
      return signDemoMessage(key, message);
    },
    async signTransaction(transaction) {
      const { signWithDemoKey } = await import("./demoSign");
      return signWithDemoKey(key, address, transaction);
    },
  };
}
