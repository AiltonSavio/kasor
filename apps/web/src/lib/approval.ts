import { DEMO_WALLET_NAME, DEV_WALLET_NAME } from "./wallet/names";

export const walletAsks = (walletName: string): boolean =>
  walletName !== DEMO_WALLET_NAME && walletName !== DEV_WALLET_NAME;

/** What to tell the Player while their wallet is open; nothing for a wallet that signs without asking. */
export const approvalLine = (walletName: string): string | undefined =>
  walletAsks(walletName) ? "Approve in your wallet" : undefined;
