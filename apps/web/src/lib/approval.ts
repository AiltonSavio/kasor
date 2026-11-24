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

/**
 * The line while the pack is being paid for: a real wallet asks the Player to approve; a built-in test wallet pays by itself,
 * so it says what is happening instead.
 */
export function payingLine(walletName: string): string {
  return walletName === "Demo wallet" || walletName === "Dev wallet"
    ? "Paying for your pack"
    : "Approve in your wallet";
}
