/** A Solana signature: base58, 64 bytes, so 86 to 88 characters. */
const SIGNATURE = /^[1-9A-HJ-NP-Za-km-z]{80,90}$/;

export function isSignature(value: string | undefined | null): value is string {
  return typeof value === "string" && SIGNATURE.test(value);
}

/** Where a Player or a judge can check a transaction: Solana Explorer, with the cluster named on devnet and nothing on mainnet. */
export function explorerTxUrl(signature: string, network: "mainnet" | "devnet"): string | undefined {
  if (!isSignature(signature)) return undefined;
  return `https://explorer.solana.com/tx/${signature}${network === "mainnet" ? "" : "?cluster=devnet"}`;
}
