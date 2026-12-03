import { DEMO_WALLET_NAME, DEV_WALLET_NAME } from "./wallet/names";

/**
 * The line shown while the wallet is asked to approve: a real wallet is asked; a built-in test wallet approves by itself.
 * `first` is the step that secures the Card, the one the Player has not seen before.
 */
export function approvalLine(walletName: string, first: boolean): string {
  const lead = first ? "Securing your Card. " : "";
  if (walletName === DEMO_WALLET_NAME) return `${lead}Approving with your demo wallet`;
  if (walletName === DEV_WALLET_NAME) return `${lead}Approving with the dev wallet`;
  return `${lead}Approve in your wallet`;
}

/** A real wallet asks the Player to approve; the built-in test wallets approve by themselves. */
export const walletAsks = (walletName: string): boolean =>
  walletName !== DEMO_WALLET_NAME && walletName !== DEV_WALLET_NAME;
