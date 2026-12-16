import { TOKEN_PROGRAM_ADDRESS } from "@kasor/sdk";
import {
  attestorGateFromEnv,
  ConfigError,
  checkCard,
  createChain,
  describeGate,
  jsonLogger,
  loadOurCompressedTable,
  loadOurPnftTable,
  type PreflightOutcome,
  preflightDraw,
  attestDraw as serviceAttestDraw,
  standardLending,
  TableError,
} from "@kasor/service";
import { type Address, address } from "@solana/kit";
import type { CustodyQuote } from "@/lib/cc";
import { NET, NETWORK, serverRpcUrl } from "@/lib/config";
import { networkHides } from "@/lib/hidden";
import { createAttestorDeps, createPreflightDeps } from "./attestor-deps";
import { definiteCache } from "./definiteCache";
import { type KeySource, keySource, signerOf } from "./serverKey";

const attestorRpcUrl = serverRpcUrl;

export type AttestInput = {
  card: string;
  player: string;
  principal: string;
  quote: CustodyQuote;
  termsVersion: number;
  maxFee: string;
  minDeadline: string;
  email?: string;
  split?: { split: string; answer: number };
};

export type AttestReason =
  | "attestor-not-configured"
  | "invalid-request"
  | "loan-not-found"
  | "loan-already-drawn"
  | "not-the-loans-player"
  | "paused"
  | "not-the-configured-attestor"
  | "card-not-in-custody"
  | "player-usdc-account-missing"
  | "no-buyback"
  | "quote-expired"
  | "quote-does-not-match"
  | "window-ended"
  | "window-too-far"
  | "too-little-time-left"
  | "below-smallest-draw"
  | "above-share-limit"
  | "above-loan-cap"
  | "above-total-cap"
  | "above-pool-funds"
  | "collector-crypt-unreachable"
  | "chain-unreachable"
  | (string & {});

export type AttestResult =
  | {
      ok: true;
      transaction: string;
      blockhash: string;
      lastValidBlockHeight: string;
      draw: {
        card: string;
        custody: string;
        loan: string;
        player: string;
        attestor: string;
        principal: string;
        fee: string;
        floor: string;
        windowEnd: string;
        deadline: string;
      };
    }
  | {
      ok: false;
      kind: "refused" | "unavailable";
      reason: AttestReason;
      message: string;
    };

type Deps = Parameters<typeof serviceAttestDraw>[1];

let deps: Promise<Deps> | undefined;
let lastReportedProblem: string | undefined;

const isConfigError = (error: unknown): error is ConfigError =>
  error instanceof ConfigError || (error instanceof Error && error.name === "ConfigError");

function notConfigured(error: ConfigError | TableError): {
  ok: false;
  kind: "unavailable";
  reason: "attestor-not-configured";
  message: string;
} {
  if (lastReportedProblem !== error.message) {
    lastReportedProblem = error.message;
    console.error(
      JSON.stringify({ level: "error", event: "attestor-not-configured", problem: error.message }),
    );
  }
  return {
    ok: false,
    kind: "unavailable",
    reason: "attestor-not-configured",
    message: "The Attestor is not configured on this server, so no loan can be started.",
  };
}

const TABLE_CHECK_MS = 5 * 60_000;
const tableChecks = definiteCache<string | undefined>(TABLE_CHECK_MS);

/** Why our compressed table cannot be used, or undefined when it can: missing, not frozen, or without the tree. */
async function compressedTableProblem(
  chain: { getConfig(): Promise<{ usdcMint: Address }> },
  rpcUrl: string,
): Promise<string | undefined> {
  const table = process.env.COMPRESSED_LOOKUP_TABLE;
  if (!table) return "COMPRESSED_LOOKUP_TABLE is not set";
  return tableChecks.get(`compressed:${table}`, async () => {
    try {
      await loadOurCompressedTable(rpcUrl, address(table), (await chain.getConfig()).usdcMint);
      return undefined;
    } catch (error) {
      if (error instanceof TableError) return error.message;
      throw error;
    }
  });
}

async function pnftTableProblem(
  chain: { getConfig(): Promise<{ usdcMint: import("@solana/kit").Address }> },
  rpcUrl: string,
): Promise<string | undefined> {
  const table = process.env.PNFT_LOOKUP_TABLE;
  if (!table) return "PNFT_LOOKUP_TABLE is not set";
  return tableChecks.get(table, async () => {
    try {
      await loadOurPnftTable(rpcUrl, address(table), (await chain.getConfig()).usdcMint);
      return undefined;
    } catch (error) {
      if (error instanceof TableError) return error.message;
      throw error;
    }
  });
}

type Ports = Pick<Deps, "attestor" | "chain" | "cc">;
let testPorts: Ports | undefined;

export function resetAttestorDepsForTests(ports?: Ports) {
  testPorts = ports;
  deps = undefined;
  tableChecks.clear();
  lendings.clear();
  lastReportedProblem = undefined;
}

function getDeps(key: KeySource): Promise<Deps> {
  deps ??= (async () => {
    const gate = attestorGateFromEnv(process.env);
    if (testPorts) return { ...testPorts, ...gate };
    const signer = await signerOf(key);
    const built = await createAttestorDeps({
      signer,
      rpcUrl: attestorRpcUrl(),
      ccApiBase: process.env.ATTESTOR_CC_API_BASE ?? NET.ccApi,
      gate,
      ...(process.env.PNFT_LOOKUP_TABLE ? { pnftLookupTable: address(process.env.PNFT_LOOKUP_TABLE) } : {}),
      ...(process.env.COMPRESSED_LOOKUP_TABLE
        ? { compressedLookupTable: address(process.env.COMPRESSED_LOOKUP_TABLE) }
        : {}),
      alertWebhookUrl: process.env.ALERT_WEBHOOK_URL,
    });
    jsonLogger().info("attestor-gate", describeGate(gate));
    return built;
  })();
  deps.catch(() => {
    deps = undefined;
  });
  return deps;
}

const LENDABLE_KEPT_MS = 30_000;
const lendings = definiteCache<"yes" | "no">(LENDABLE_KEPT_MS);

class Unread extends Error {}

async function lending(name: "pnft" | "legacy" | "compressed", key: KeySource): Promise<boolean> {
  try {
    const answer = await lendings.get(name, async () => {
      const result = await standardLending(name, await getDeps(key));
      if (result === "unknown") throw new Unread();
      return result;
    });
    return answer === "yes";
  } catch (error) {
    if (!(error instanceof Unread) && !isConfigError(error)) {
      jsonLogger().error(`${name}-lending-unavailable`, {
        problem: error instanceof Error ? error.message : String(error),
      });
    }
    return false;
  }
}

async function signingDeps(): Promise<Deps | ReturnType<typeof notConfigured>> {
  const key = keySource(process.env, "ATTESTOR_KEY");
  if (!key) {
    return {
      ok: false,
      kind: "unavailable",
      reason: "attestor-not-configured",
      message: "Neither ATTESTOR_KEY nor ATTESTOR_KEY_FILE is set on this server, so no loan can be started.",
    };
  }
  try {
    return await getDeps(key);
  } catch (error) {
    if (isConfigError(error) || error instanceof TableError) return notConfigured(error);
    return {
      ok: false,
      kind: "unavailable",
      reason: "attestor-not-configured",
      message: "The Attestor's key file could not be read, so no loan can be started.",
    };
  }
}

export async function cardLending(card: Address, player: Address) {
  const resolved = await signingDeps();
  if ("ok" in resolved) return resolved;
  const result = await checkCard({ card, player }, resolved);
  return result.ok ? result : ({ ok: false, reason: result.reason } as const);
}

/** Our compressed table's address when it is set and usable; a check that cannot be read counts as not usable. */
async function usableCompressedTable(): Promise<string | undefined> {
  const table = process.env.COMPRESSED_LOOKUP_TABLE;
  if (!table) return undefined;
  const rpcUrl = attestorRpcUrl();
  try {
    return (await compressedTableProblem(createChain({ rpcUrl }), rpcUrl)) === undefined ? table : undefined;
  } catch {
    return undefined;
  }
}

async function usablePnftTable(): Promise<string | undefined> {
  const table = process.env.PNFT_LOOKUP_TABLE;
  if (!table) return undefined;
  const rpcUrl = attestorRpcUrl();
  try {
    return (await pnftTableProblem(createChain({ rpcUrl }), rpcUrl)) === undefined ? table : undefined;
  } catch {
    return table;
  }
}

export async function attestorCapabilities(): Promise<{
  email: boolean;
  borrowing: boolean;
  pnft: boolean;
  legacy: boolean;
  compressed: boolean;
  pnftTable?: string;
  compressedTable?: string;
}> {
  const [pnftTable, compressedTable] = await Promise.all([
    usablePnftTable().catch(() => undefined),
    usableCompressedTable(),
  ]);
  const withTable = <T extends object>(answer: T) => ({
    ...answer,
    ...(pnftTable ? { pnftTable } : {}),
    ...(compressedTable ? { compressedTable } : {}),
  });
  try {
    const gate = attestorGateFromEnv(process.env);
    const key = keySource(process.env, "ATTESTOR_KEY");
    const borrowing = key !== undefined;
    const pnft = key !== undefined && gate.pnft !== "off" && (await lending("pnft", key));
    const legacy =
      key !== undefined && gate.legacy !== "off" && pnftTable !== undefined && (await lending("legacy", key));
    const compressed =
      key !== undefined &&
      gate.compressed !== "off" &&
      compressedTable !== undefined &&
      (await lending("compressed", key));
    return withTable({ email: gate.emails !== "off", borrowing, pnft, legacy, compressed });
  } catch (error) {
    if (isConfigError(error)) notConfigured(error);
    else
      console.error(
        JSON.stringify({ level: "error", event: "attestor-capabilities-failed", problem: String(error) }),
      );
    return withTable({ email: false, borrowing: false, pnft: false, legacy: false, compressed: false });
  }
}

export async function attestDraw(input: AttestInput): Promise<AttestResult> {
  if (networkHides(NETWORK, "borrow"))
    return {
      ok: false,
      kind: "refused",
      reason: "borrowing-unavailable",
      message: "Borrowing is unavailable.",
    };
  const resolved = await signingDeps();
  if ("ok" in resolved) return resolved;
  const outcome = await serviceAttestDraw(input, resolved);
  const log = jsonLogger();
  if (!outcome.ok) {
    log[outcome.kind === "refused" ? "warn" : "error"](
      outcome.kind === "refused" ? "draw-refused" : "draw-unavailable",
      { reason: outcome.reason, message: outcome.message, totals: outcome.totals },
    );
    return { ok: false, kind: outcome.kind, reason: outcome.reason, message: outcome.message };
  }
  const d = outcome.draw;
  log.info("draw-attested", {
    card: d.card,
    player: d.player,
    principal: d.principal,
    windowEnd: d.windowEnd,
    deadline: d.deadline,
    totals: outcome.totals,
  });
  return {
    ok: true,
    transaction: outcome.transaction,
    blockhash: outcome.blockhash,
    lastValidBlockHeight: outcome.lastValidBlockHeight.toString(),
    draw: {
      card: d.card,
      custody: d.custody,
      loan: d.loan,
      player: d.player,
      attestor: d.attestor,
      principal: d.principal.toString(),
      fee: d.fee.toString(),
      floor: d.floor.toString(),
      windowEnd: d.windowEnd.toString(),
      deadline: d.deadline.toString(),
    },
  };
}

export type PreflightInput = { player: string; principal: string; price?: string; card?: string };

export type PreflightResult =
  | { ok: true; totals: { outstandingPrincipal: string; forfeitedUnpaid: string; maxOutstanding: string } }
  | { ok: false; kind: "refused" | "unavailable"; reason: AttestReason; message: string };

export async function preflight(input: PreflightInput): Promise<PreflightResult> {
  let gate: ReturnType<typeof attestorGateFromEnv>;
  try {
    gate = attestorGateFromEnv(process.env);
  } catch (error) {
    if (!isConfigError(error)) throw error;
    return notConfigured(error);
  }
  let deps: Parameters<typeof preflightDraw>[1];
  try {
    deps = createPreflightDeps({
      rpcUrl: attestorRpcUrl(),
      gate,
      alertWebhookUrl: process.env.ALERT_WEBHOOK_URL,
    });
    if (testPorts) deps.chain = testPorts.chain;
  } catch (error) {
    if (!isConfigError(error)) throw error;
    return notConfigured(error);
  }
  if ((gate.pnft !== "off" || gate.legacy !== "off") && input.card) {
    const account = await deps.chain.getAccount(address(input.card)).catch(() => null);
    if (account?.owner === TOKEN_PROGRAM_ADDRESS) {
      let problem: string | undefined;
      try {
        problem = await pnftTableProblem(deps.chain, attestorRpcUrl());
      } catch (error) {
        jsonLogger().warn("pnft-table-unread", {
          problem: error instanceof Error ? error.message : String(error),
        });
        return {
          ok: false,
          kind: "unavailable",
          reason: "chain-unreachable",
          message: "We could not reach the Solana network. Try again in a moment.",
        };
      }
      if (problem) {
        jsonLogger().error("pnft-table-unusable", { problem });
        return {
          ok: false,
          kind: "refused",
          reason: "pnft-not-enabled",
          message: "Borrowing against this kind of Card is not open yet.",
        };
      }
    }
  }
  const outcome: PreflightOutcome = await preflightDraw(input, deps);
  if (!outcome.ok) {
    jsonLogger().info("draw-preflight-refused", { reason: outcome.reason, totals: outcome.totals });
    return { ok: false, kind: outcome.kind, reason: outcome.reason, message: outcome.message };
  }
  const t = outcome.totals;
  return {
    ok: true,
    totals: {
      outstandingPrincipal: t.outstandingPrincipal.toString(),
      forfeitedUnpaid: t.forfeitedUnpaid.toString(),
      maxOutstanding: t.maxOutstanding.toString(),
    },
  };
}
