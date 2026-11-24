import { createChain, createCollectorCrypt, type GateDeps, loadLookupTable } from "@card-margin/service";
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
  /** Replaceable in tests. */
  loadTable?: (rpcUrl: string, table: Address) => Promise<Record<Address, Address[]>>;
}): Promise<Deps> {
  const load = input.loadTable ?? loadLookupTable;
  return {
    attestor: input.signer,
    chain: createChain({ rpcUrl: input.rpcUrl }),
    cc: createCollectorCrypt({ baseUrl: input.ccApiBase }),
    lookupTables: await load(input.rpcUrl, SETTLE_LOOKUP_TABLE),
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
  };
}
