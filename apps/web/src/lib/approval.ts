import { DEMO_WALLET_NAME, DEV_WALLET_NAME } from "./wallet/names";

export function approvalLine(walletName: string, first: boolean): string {
  const lead = first ? "Securing your Card. " : "";
  if (walletName === DEMO_WALLET_NAME) return `${lead}Approving with your demo wallet`;
  if (walletName === DEV_WALLET_NAME) return `${lead}Approving with the dev wallet`;
  return `${lead}Approve in your wallet`;
}

export const walletAsks = (walletName: string): boolean =>
  walletName !== DEMO_WALLET_NAME && walletName !== DEV_WALLET_NAME;
