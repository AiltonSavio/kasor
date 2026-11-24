/**
 * The line shown while the wallet is asked to approve: a real wallet is asked; a built-in test wallet approves by itself.
 * `first` is the step that secures the Card, the one the Player has not seen before.
 */
export function approvalLine(walletName: string, first: boolean): string {
  const lead = first ? "Securing your Card. " : "";
  if (walletName === "Demo wallet") return `${lead}Approving with your demo wallet`;
  if (walletName === "Dev wallet") return `${lead}Approving with the dev wallet`;
  return `${lead}Approve in your wallet`;
}
