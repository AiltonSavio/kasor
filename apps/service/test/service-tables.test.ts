import { type Address, address } from "@solana/kit";
import { expect, it } from "vitest";
import { loadServiceTables } from "../src/service-tables";

const core = address("Ck24TLt6CTpYRxnw9E1kzDibNXJuhyoJR6gPiKscs4Rs");
const pnft = address("HKv5pvGESQB7EQyzrypGyhJvP1YSn74uVx9mQWqEH9B8");
const compressed = address("9xQeWvG8dTXLtwLMsmCgUdZQCaZtTAHQq5oZVSGeMGKk");
const base = { rpcUrl: "https://example.com", lookupTable: core };
const reads = {
  loadLookupTable: async (_rpc: string, table: Address) => ({ [table]: [] }),
  loadOurPnftTable: async (_rpc: string, table: Address, mint: Address) => ({ [table]: [mint] }),
  loadOurCompressedTable: async (_rpc: string, table: Address, mint: Address) => ({ [table]: [mint, table] }),
  createChain: () => ({ getConfig: async () => ({ usdcMint: core }) }),
};
const lending = {
  host: "attestor",
  pnftRuleSetRevision: undefined,
  legacyNft: false,
  compressedCards: false,
} as const;
const bot = { host: "bot", pnftRuleSetRevision: undefined } as const;

for (const rule of [lending, bot]) {
  it(`${rule.host} requires Core even with every other standard off`, async () => {
    await expect(loadServiceTables({ ...base, lookupTable: undefined }, rule, reads)).rejects.toThrow(
      "LOOKUP_TABLE is required",
    );
    expect(await loadServiceTables(base, rule, reads)).toEqual({ lookupTables: { [core]: [] } });
  });

  it(`${rule.host} requires the pNFT table even for reviewed revision zero`, async () => {
    await expect(loadServiceTables(base, { ...rule, pnftRuleSetRevision: 0 }, reads)).rejects.toThrow(
      "PNFT_LOOKUP_TABLE is required",
    );
  });

  it(`${rule.host} keeps all three configured tables separate even without lending`, async () => {
    const tables = await loadServiceTables(
      { ...base, pnftLookupTable: pnft, compressedLookupTable: compressed },
      rule,
      reads,
    );
    expect(tables).toEqual({
      lookupTables: { [core]: [] },
      pnftLookupTables: { [pnft]: [core] },
      compressedLookupTables: { [compressed]: [core, compressed] },
    });
  });
}

for (const [standard, name] of [
  ["legacyNft", "PNFT_LOOKUP_TABLE"],
  ["compressedCards", "COMPRESSED_LOOKUP_TABLE"],
] as const) {
  it(`${standard} lending requires ${name} only for the Attestor`, async () => {
    const config = { ...base, [standard]: true };
    await expect(loadServiceTables(config, { ...lending, [standard]: true }, reads)).rejects.toThrow(name);
    expect(await loadServiceTables(config, bot, reads)).toEqual({ lookupTables: { [core]: [] } });
  });
}
