import type { ChainOptions } from "./chain";
import type { BotConfig } from "./env";

export function botChainOptions(
  config: BotConfig,
  wiring: Pick<ChainOptions, "lookupTables" | "pnftLookupTables" | "compressedLookupTables" | "onRpcRetry">,
): ChainOptions {
  return {
    rpcUrl: config.rpcUrl,
    ...wiring,
    confirmTimeoutMs: config.confirmTimeoutSecs * 1_000,
    dryRun: config.dryRun,
  };
}
