/** The progress line while a transaction is being signed: a real wallet is asked; a built-in test wallet signs by itself. */
export function approvalLine(walletName: string, what: "Deposit" | "Borrow"): string {
  // The Player reads "the loan", not the name of the instruction.
  const noun = what === "Borrow" ? "loan" : what;
  if (walletName === "Demo wallet") return `Signing the ${noun} with your demo wallet`;
  if (walletName === "Dev wallet") return `Signing the ${noun} with the dev wallet`;
  return `Approve the ${noun} in your wallet`;
}
