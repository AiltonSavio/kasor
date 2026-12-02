import {
  createDefaultAuthorizationCache,
  createDefaultChainSelector,
  createDefaultWalletNotFoundHandler,
  registerMwa,
} from "@solana-mobile/wallet-standard-mobile";
import { PRODUCT_NAME } from "../brand";
import { CHAIN } from "../config";

let registered = false;

/** What the phone's wallet shows on a connect request. The protocol wants the icon as a path relative to `uri`. */
export function mobileWalletIdentity(origin: string): { name: string; uri: string; icon: string } {
  return { name: PRODUCT_NAME, uri: origin, icon: "brand/kasor-seal-192.png" };
}

/**
 * Registers Mobile Wallet Adapter as a wallet-standard wallet, once per page. The library offers it only where it can reach
 * the phone's wallet apps: an Android browser on https, not a wallet's in-app browser (that one injects its own wallet).
 */
export function registerMobileWallet(): void {
  if (registered) return;
  registered = true;
  registerMwa({
    appIdentity: mobileWalletIdentity(window.location.origin),
    authorizationCache: createDefaultAuthorizationCache(),
    chains: [CHAIN],
    chainSelector: createDefaultChainSelector(),
    onWalletNotFound: createDefaultWalletNotFoundHandler(),
  });
}
