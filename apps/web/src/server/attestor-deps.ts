import {
  ConfigError,
  createChain,
  createCollectorCrypt,
  type GateDeps,
  jsonLogger,
  loadLookupTable,
  loadOurPnftTable,
} from "@card-margin/service";
import type { Address } from "@solana/kit";
import { SETTLE_LOOKUP_TABLE } from "../lib/lookupTable";

type Service = typeof import("@card-margin/service");
type Deps = Parameters<Service["attestDraw"]>[1];

/**
 * What the Attestor needs, including the lookup table the Settle uses (one address, from `lib/lookupTable.ts`): without
 * it a Draw with a long Collector Crypt memo does not fit in one transaction and the service refuses it.
 */
export async function createAttestorDeps(input: {
  signer: Deps["attestor"];
  rpcUrl: string;
  ccApiBase: string;
  /** Who may borrow, the buyback allowance check and the email store: required, so a caller cannot leave one out. */
  gate: GateDeps;
  /**
   * Our own lookup table for programmable NFTs (`PNFT_LOOKUP_TABLE`): required when the gate switches pNFTs on, because a
   * pNFT Draw does not fit in a packet without it.
   */
  pnftLookupTable?: Address;
  /** Replaceable in tests. */
  loadTable?: (rpcUrl: string, table: Address) => Promise<Record<Address, Address[]>>;
  /** Loads our pNFT table after checking it is frozen, active and ours; replaceable in tests. */
  loadPnftTable?: (rpcUrl: string, table: Address) => Promise<Record<Address, Address[]>>;
}): Promise<Deps> {
  const load = input.loadTable ?? loadLookupTable;
  if (input.gate.pnft !== "off" && !input.pnftLookupTable) {
    throw new ConfigError([
      "PNFT_LOOKUP_TABLE is required when PNFT_REVIEWED_RULE_SET_REVISION is set: a pNFT transaction does not fit in a packet without our own table",
    ]);
  }
  const chain = createChain({ rpcUrl: input.rpcUrl });
  return {
    attestor: input.signer,
    chain,
    cc: createCollectorCrypt({ baseUrl: input.ccApiBase }),
    lookupTables: await load(input.rpcUrl, SETTLE_LOOKUP_TABLE),
    ...(input.pnftLookupTable
      ? {
          pnftLookupTables: await (
            input.loadPnftTable ??
            (async (rpcUrl: string, table: Address) =>
              loadOurPnftTable(rpcUrl, table, (await chain.getConfig()).usdcMint))
          )(input.rpcUrl, input.pnftLookupTable),
        }
      : {}),
    alert: (alert) => {
      jsonLogger().error("attestor-alert", { event: alert.event, text: alert.text });
    },
    ...input.gate,
  };
}

/**
 * What the preflight needs: the chain and the same gates, and no signer, so a dry run never reads the Attestor's key.
 */
export function createPreflightDeps(input: { rpcUrl: string; gate: GateDeps }) {
  return {
    chain: createChain({ rpcUrl: input.rpcUrl }),
    allowedPlayers: input.gate.allowedPlayers,
    allowance: input.gate.allowance,
    pnft: input.gate.pnft,
    alert: (alert: { event: string; text: string }) => {
      jsonLogger().error("attestor-alert", { event: alert.event, text: alert.text });
    },
  };
}
