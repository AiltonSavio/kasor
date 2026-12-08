import {
  ConfigError,
  createAttestorAlerts,
  createChain,
  createCollectorCrypt,
  type GateDeps,
  jsonLogger,
  loadLookupTable,
  loadOurCompressedTable,
  loadOurPnftTable,
} from "@kasor/service";
import type { Address } from "@solana/kit";
import { SETTLE_LOOKUP_TABLE } from "../lib/lookupTable";

const NEEDS_WEBHOOK =
  "ALERT_WEBHOOK_URL is required when PNFT_REVIEWED_RULE_SET_REVISION is set: a rule set that changes under Cards already held must reach a person, and a log line does not";

type AttestorAlertSink = ReturnType<typeof createAttestorAlerts>;
const sinks = new Map<string, AttestorAlertSink>();

function alertsFor(webhookUrl: string | undefined, fetchFn?: typeof fetch): AttestorAlertSink {
  const key = webhookUrl ?? "";
  let sink = sinks.get(key);
  if (!sink) {
    sink = createAttestorAlerts({ logger: jsonLogger(), webhookUrl, ...(fetchFn ? { fetch: fetchFn } : {}) });
    sinks.set(key, sink);
  }
  return sink;
}

type Service = typeof import("@kasor/service");
type Deps = Parameters<Service["attestDraw"]>[1];

export async function createAttestorDeps(input: {
  signer: Deps["attestor"];
  rpcUrl: string;
  ccApiBase: string;
  gate: GateDeps;
  pnftLookupTable?: Address;
  compressedLookupTable?: Address;
  pm?: Deps["pm"];
  alertWebhookUrl?: string;
  alertFetch?: typeof fetch;
  loadTable?: (rpcUrl: string, table: Address) => Promise<Record<Address, Address[]>>;
  loadPnftTable?: (rpcUrl: string, table: Address) => Promise<Record<Address, Address[]>>;
  loadCompressedTable?: (rpcUrl: string, table: Address) => Promise<Record<Address, Address[]>>;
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
  if (input.gate.compressed !== "off" && !input.compressedLookupTable) {
    throw new ConfigError([
      "COMPRESSED_LOOKUP_TABLE is required when COMPRESSED_CARDS_ENABLED is on: a compressed Settle does not fit in a packet without our own table",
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
    ...(input.compressedLookupTable
      ? {
          compressedLookupTables: await (
            input.loadCompressedTable ??
            (async (rpcUrl: string, table: Address) =>
              loadOurCompressedTable(rpcUrl, table, (await chain.getConfig()).usdcMint))
          )(input.rpcUrl, input.compressedLookupTable),
        }
      : {}),
    alert: alertsFor(input.alertWebhookUrl, input.alertFetch),
    ...(input.pm ? { pm: input.pm } : {}),
    ...input.gate,
  };
}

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
    compressed: input.gate.compressed,
    alert: alertsFor(input.alertWebhookUrl, input.alertFetch),
  };
}
