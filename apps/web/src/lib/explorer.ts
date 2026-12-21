const SIGNATURE = /^[1-9A-HJ-NP-Za-km-z]{80,90}$/;

export function isSignature(value: string | undefined | null): value is string {
  return typeof value === "string" && SIGNATURE.test(value);
}

function cluster(network: "mainnet" | "devnet") {
  return network === "mainnet" ? "" : "?cluster=devnet";
}
export function explorerAddressUrl(address: string, network: "mainnet" | "devnet") {
  return `https://explorer.solana.com/address/${encodeURIComponent(address)}${cluster(network)}`;
}

export function explorerTxUrl(signature: string, network: "mainnet" | "devnet"): string | undefined {
  if (!isSignature(signature)) return undefined;
  return `https://explorer.solana.com/tx/${signature}${cluster(network)}`;
}
