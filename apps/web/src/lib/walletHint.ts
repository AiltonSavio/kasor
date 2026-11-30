// What the header draws before the app has started. A wallet that comes back after a reload (the demo wallet, the dev
// wallet) is reopened by the app, which takes a moment; its address is remembered here so the page can draw the header's
// wallet button as it will be from the first paint, instead of a placeholder that is swapped later.

export const WALLET_ADDRESS_KEY = "card-margin:wallet-address";

/** Remembers the address of a wallet that comes back after a reload, or forgets it (`undefined`). */
export function rememberWalletAddress(address: string | undefined): void {
  try {
    if (address) localStorage.setItem(WALLET_ADDRESS_KEY, address);
    else localStorage.removeItem(WALLET_ADDRESS_KEY);
  } catch {
    // storage can be blocked: the header then holds quiet blocks until the wallet is back
  }
}

/**
 * The script the page runs before anything is drawn. It marks the root with what this browser remembers: `data-wallet="back"`
 * and the short address in `--wallet-short` when a wallet comes back, `data-wallet="none"` when none does, and nothing when
 * it cannot tell. The held header (`.header-hold`) is styled from these. `demo` and `dev` say which wallets this build
 * reopens, as `WalletProvider` does.
 */
export function headerHintScript(build: { demo: boolean; dev: boolean }): string {
  return `(function(){try{var r=document.documentElement,s=localStorage,k=s.getItem("card-margin:wallet"),a=s.getItem(${JSON.stringify(WALLET_ADDRESS_KEY)}),b=(${build.demo}&&k==="demo"&&!!s.getItem("card-margin:demo-wallet"))||(${build.dev}&&k==="dev");if(!b)r.dataset.wallet="none";else if(a){r.dataset.wallet="back";r.style.setProperty("--wallet-short",JSON.stringify(a.slice(0,4)+"\\u2026"+a.slice(-4)))}}catch(e){}})()`;
}
