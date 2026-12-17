import type { Network } from "./config";

export const PULL_WALLET_NOTICE_EFFECTIVE_AT: Readonly<Record<Network, number | undefined>> = {
  devnet: Date.parse("2026-12-18T00:00:00Z"),
  mainnet: undefined,
};

export const PULL_NOTICE =
  "When you open a Pack from a token’s page or address, your wallet is shown in short form and your pull is listed on that page for good and may be posted in that community’s groups.";
