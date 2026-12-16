import * as service from "@kasor/service";
import {
  ConfigError,
  createAttestorAlerts,
  createChain,
  createCollectorCrypt,
  type GateDeps,
  jsonLogger,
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
  alertWebhookUrl?: string;
  alertFetch?: typeof fetch;
}): Promise<Deps> {
  const { gate } = input;
  if (gate.pnft !== "off" && input.pnftLookupTable && !input.alertWebhookUrl) {
    throw new ConfigError([NEEDS_WEBHOOK]);
  }
  const tables = await service.loadServiceTables(
    {
      rpcUrl: input.rpcUrl,
      lookupTable: SETTLE_LOOKUP_TABLE,
      pnftLookupTable: input.pnftLookupTable,
      compressedLookupTable: input.compressedLookupTable,
    },
    {
      host: "web",
      pnftRuleSetRevision: gate.pnft === "off" ? undefined : gate.pnft.reviewedRuleSetRevision,
      legacyNft: gate.legacy !== "off",
      compressedCards: gate.compressed !== "off",
    },
    service,
  );
  return {
    attestor: input.signer,
    chain: createChain({ rpcUrl: input.rpcUrl }),
    cc: createCollectorCrypt({ baseUrl: input.ccApiBase }),
    ...tables,
    alert: alertsFor(input.alertWebhookUrl, input.alertFetch),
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
