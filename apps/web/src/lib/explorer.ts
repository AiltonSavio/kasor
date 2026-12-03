const SIGNATURE = /^[1-9A-HJ-NP-Za-km-z]{80,90}$/;

export function isSignature(value: string | undefined | null): value is string {
  return typeof value === "string" && SIGNATURE.test(value);
}

export function explorerTxUrl(signature: string, network: "mainnet" | "devnet"): string | undefined {
  if (!isSignature(signature)) return undefined;
  return `https://explorer.solana.com/tx/${signature}${network === "mainnet" ? "" : "?cluster=devnet"}`;
}
