import { isCapable, type WalletRegistration } from "./wallet/capability";
import { MOBILE_WALLET_NAME } from "./wallet/phone";

type BrowserWallets = {
  phantom?: unknown;
  solflare?: unknown;
  standard?: readonly WalletRegistration[];
};

export function isPhone(userAgent: string) {
  return /iPhone|iPod|Android|Windows Phone|Mobile/i.test(userAgent);
}

export function walletDestination(userAgent: string, { phantom, solflare, standard }: BrowserWallets) {
  // Kasor can register the phone adapter itself, even in a regular browser.
  const injected =
    phantom ||
    solflare ||
    standard?.some((wallet) => wallet.name !== MOBILE_WALLET_NAME && isCapable(wallet));
  return isPhone(userAgent) && !injected ? "choose" : "token";
}

export function walletLinks(origin: string, path: string) {
  const browse = `${encodeURIComponent(origin + path)}?ref=${encodeURIComponent(origin)}`;
  return {
    phantom: `https://phantom.com/ul/browse/${browse}`,
    solflare: `https://solflare.com/ul/v1/browse/${browse}`,
  };
}
