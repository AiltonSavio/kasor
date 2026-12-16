import type { Address } from "@solana/kit";
import * as chain from "./chain";
import { ConfigError, type TableRule, tableProblems } from "./env";

type TableReads = Pick<typeof chain, "loadLookupTable" | "loadOurPnftTable" | "loadOurCompressedTable"> & {
  createChain(options: { rpcUrl: string }): { getConfig(): Promise<{ usdcMint: Address }> };
};

export async function loadServiceTables(
  input: {
    rpcUrl: string;
    lookupTable: Address | undefined;
    pnftLookupTable?: Address;
    compressedLookupTable?: Address;
  },
  rule: TableRule,
  reads: TableReads = chain,
) {
  const { rpcUrl, lookupTable, pnftLookupTable, compressedLookupTable } = input;
  if (!lookupTable) throw new ConfigError(["LOOKUP_TABLE is required"]);
  const problems = tableProblems(input, rule);
  if (problems.length) throw new ConfigError(rule.host === "web" ? problems.slice(0, 1) : problems);

  const lookupTables = await reads.loadLookupTable(rpcUrl, lookupTable);
  if (!pnftLookupTable && !compressedLookupTable) return { lookupTables };
  const { usdcMint } = await reads.createChain({ rpcUrl }).getConfig();
  return {
    lookupTables,
    ...(pnftLookupTable
      ? { pnftLookupTables: await reads.loadOurPnftTable(rpcUrl, pnftLookupTable, usdcMint) }
      : {}),
    ...(compressedLookupTable
      ? {
          compressedLookupTables: await reads.loadOurCompressedTable(rpcUrl, compressedLookupTable, usdcMint),
        }
      : {}),
  };
}
