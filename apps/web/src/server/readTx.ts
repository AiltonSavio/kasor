/** Version 1 transactions are on mainnet (seen 2026-12-10); asking for them also returns legacy and version 0 ones. */
export const READ_TX = {
  encoding: "json",
  commitment: "finalized",
  maxSupportedTransactionVersion: 1,
} as const;
