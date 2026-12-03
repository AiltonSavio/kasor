export const WALLET_ADDRESS_KEY = "kasor:wallet-address";

export function rememberWalletAddress(address: string | undefined): void {
  try {
    if (address) localStorage.setItem(WALLET_ADDRESS_KEY, address);
    else localStorage.removeItem(WALLET_ADDRESS_KEY);
  } catch {}
}

export function headerHintScript(build: { demo: boolean; dev: boolean }): string {
  return `(function(){try{var r=document.documentElement,s=localStorage,k=s.getItem("kasor:wallet"),a=s.getItem(${JSON.stringify(WALLET_ADDRESS_KEY)}),b=(${build.demo}&&k==="demo"&&!!s.getItem("kasor:demo-wallet"))||(${build.dev}&&k==="dev");if(!b)r.dataset.wallet="none";else if(a){r.dataset.wallet="back";r.style.setProperty("--wallet-short",JSON.stringify(a.slice(0,4)+"\\u2026"+a.slice(-4)))}}catch(e){}})()`;
}
