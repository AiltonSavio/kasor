import { isAddress } from "@solana/kit";
import { DEMO_WALLET_NAME, DEV_WALLET_NAME } from "./wallet/names";

export const WALLET_ADDRESS_KEY = "kasor:wallet-address";

const STANDARD = "standard:";

/** What `kasor:wallet` holds for a wallet that comes back after a reload: the demo wallet, the dev wallet or a browser wallet's name. */
export function rememberedAs(wallet: { name: string }): string {
  if (wallet.name === DEV_WALLET_NAME) return "dev";
  if (wallet.name === DEMO_WALLET_NAME) return "demo";
  return STANDARD + wallet.name;
}

export function rememberedStandardWallet(remembered: string | null): string | undefined {
  return remembered?.startsWith(STANDARD) ? remembered.slice(STANDARD.length) : undefined;
}

/** The address the remembered wallet had on its last visit, before it is back. */
export function rememberedWalletAddress(): string | undefined {
  try {
    const known = localStorage.getItem(WALLET_ADDRESS_KEY);
    return known && isAddress(known) ? known : undefined;
  } catch {
    return undefined;
  }
}

export function rememberWalletAddress(address: string | undefined): void {
  try {
    if (address) localStorage.setItem(WALLET_ADDRESS_KEY, address);
    else localStorage.removeItem(WALLET_ADDRESS_KEY);
  } catch {}
}

export function headerHintScript(build: { demo: boolean; dev: boolean }): string {
  return `(function(){try{var r=document.documentElement,s=localStorage,k=s.getItem("kasor:wallet"),a=s.getItem(${JSON.stringify(WALLET_ADDRESS_KEY)}),b=(${build.demo}&&k==="demo"&&!!s.getItem("kasor:demo-wallet"))||(${build.dev}&&k==="dev")||(k||"").indexOf(${JSON.stringify(STANDARD)})===0;if(!b)r.dataset.wallet="none";else if(a){r.dataset.wallet="back";r.style.setProperty("--wallet-short",JSON.stringify(a.slice(0,4)+"\\u2026"+a.slice(-4)))}}catch(e){}})()`;
}
