import {
  ConfigError,
  createAttestorAlerts,
  createChain,
  createCollectorCrypt,
  type GateDeps,
  jsonLogger,
  loadLookupTable,
  loadOurPnftTable,
} from "@card-margin/service";
import type { Address } from "@solana/kit";
import { SETTLE_LOOKUP_TABLE } from "../lib/lookupTable";

const NEEDS_WEBHOOK =
  "ALERT_WEBHOOK_URL is required when PNFT_REVIEWED_RULE_SET_REVISION is set: a rule set that changes under Cards already held must reach a person, and a log line does not";

type AttestorAlertSink = ReturnType<typeof createAttestorAlerts>;
const sinks = new Map<string, AttestorAlertSink>();

/**
 * The alert sink for a webhook: the log line and one POST an hour for each kind of alert. One sink per webhook for the whole
 * server, so the Attestor's route and the preflight's share one hourly limit instead of each posting its own.
 */
function alertsFor(webhookUrl: string | undefined, fetchFn?: typeof fetch): AttestorAlertSink {
  const key = webhookUrl ?? "";
  let sink = sinks.get(key);
  if (!sink) {
    sink = createAttestorAlerts({ logger: jsonLogger(), webhookUrl, ...(fetchFn ? { fetch: fetchFn } : {}) });
    sinks.set(key, sink);
  }
  return sink;
}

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
  /** Our pm-AMM market creator and its markets' lookup table: with both, a bet rides with its Draw in one approval. */
  pm?: Deps["pm"];
  /** Where an alert about a rule set that changed is posted (`ALERT_WEBHOOK_URL`); required when the gate switches pNFTs on. */
  alertWebhookUrl?: string;
  /** Replaceable in tests. */
  alertFetch?: typeof fetch;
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
  if (input.gate.pnft !== "off" && !input.alertWebhookUrl) throw new ConfigError([NEEDS_WEBHOOK]);
  if (input.gate.legacy !== "off" && !input.pnftLookupTable) {
    throw new ConfigError([
      "PNFT_LOOKUP_TABLE is required when LEGACY_NFT_ENABLED is on: a legacy Settle does not fit in a packet without our own table",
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
    alert: alertsFor(input.alertWebhookUrl, input.alertFetch),
    ...(input.pm ? { pm: input.pm } : {}),
    ...input.gate,
  };
}

/**
 * What the preflight needs: the chain and the same gates, and no signer, so a dry run never reads the Attestor's key.
 */
export function createPreflightDeps(input: {
  rpcUrl: string;
  gate: GateDeps;
  alertWebhookUrl?: string;
  alertFetch?: typeof fetch;
}) {
  if (input.gate.pnft !== "off" && !input.alertWebhookUrl) throw new ConfigError([NEEDS_WEBHOOK]);
  return {
    chain: createChain({ rpcUrl: input.rpcUrl }),
    allowedPlayers: input.gate.allowedPlayers,
    allowance: input.gate.allowance,
    pnft: input.gate.pnft,
    legacy: input.gate.legacy,
    alert: alertsFor(input.alertWebhookUrl, input.alertFetch),
  };
}
