/** The progress line while a transaction is being signed: a real wallet is asked; a built-in test wallet signs by itself. */
export function approvalLine(walletName: string, what: "Deposit" | "Draw"): string {
  if (walletName === "Demo wallet") return `Signing the ${what} with your demo wallet`;
  if (walletName === "Dev wallet") return `Signing the ${what} with the dev wallet`;
  return `Approve the ${what} in your wallet`;
}
