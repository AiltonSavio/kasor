// The one place the web app meets the Attestor: the service package's `attestDraw`, run in the route handler on the
// server. The Attestor's key file is read here and nowhere else; it is never sent to the browser or logged. If its
// path is not configured, no Draw is started and the answer says so plainly.
import {
  attestorGateFromEnv,
  ConfigError,
  createChain,
  describeGate,
  jsonLogger,
  legacyLendable,
  loadOurPnftTable,
  loadSigner,
  type PreflightOutcome,
  pnftLendable,
  preflightDraw,
  attestDraw as serviceAttestDraw,
  TableError,
} from "@card-margin/service";
import { type Address, address } from "@solana/kit";
import { TOKEN_PROGRAM_ADDRESS } from "@solana-program/token";
import type { CustodyQuote } from "@/lib/cc";
import { NET, serverRpcUrl } from "@/lib/config";
import type { SwapAsk } from "@/lib/pm/bundle";
import { createAttestorDeps, createPreflightDeps } from "./attestor-deps";
import { definiteCache } from "./definiteCache";

const attestorRpcUrl = serverRpcUrl;

export type AttestInput = {
  /** The Card's address; the Attestor reads its `buybackExpiresAt` itself. */
  card: string;
  player: string;
  /** Principal in USDC base units, as a decimal string. */
  principal: string;
  /** The `quote` Collector Crypt signed for the Card's Custody. */
  quote: CustodyQuote;
  /** The terms version the Player was shown; the Draw is signed under it and no other. */
  termsVersion: number;
  /** The largest fee the Player was shown, in USDC base units, as a decimal string. */
  maxFee: string;
  /** The earliest Deadline the Player was shown, in unix seconds, as a decimal string. */
  minDeadline: string;
  /** Optional: used once, for a message if the automatic sale fails, and deleted when the Loan closes. */
  email?: string;
  /** Optional: the bet the Loan pays for, to ride in the same approval (ticket 46). */
  swap?: SwapAsk;
  /** Ticket 77: the Pack Split seat to take in the Draw's transaction. */
  split?: { split: string; answer: number };
};

/** Lower-case kebab reasons the service returns, plus the one this module adds when it is not configured. */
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
      /** A base64 Draw transaction already signed by the Attestor, waiting for the Player's signature. */
      transaction: string;
      blockhash: string;
      lastValidBlockHeight: string;
      /** What the Draw will set on the Loan: addresses, and USDC base units / unix seconds as decimal strings. */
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
      /** Present when the Draw carries the Player's bet: the market table its transaction also looks addresses up in. */
      swap?: { table: string };
    }
  | {
      ok: false;
      /** "refused": the request cannot succeed as asked. "unavailable": try again later. */
      kind: "refused" | "unavailable";
      reason: AttestReason;
      message: string;
    };

type Deps = Parameters<typeof serviceAttestDraw>[1];

let deps: Promise<Deps> | undefined;
let lastReportedProblem: string | undefined;

/** A `ConfigError` even when the class was bundled twice and `instanceof` cannot tell. */
const isConfigError = (error: unknown): error is ConfigError =>
  error instanceof ConfigError || (error instanceof Error && error.name === "ConfigError");

/**
 * The gate settings did not parse: say why, once at error level (not once per request), and tell the caller plainly that
 * this server is not configured. Never an exception from a route.
 */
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

/** How long a check of our pNFT lookup table is kept: the table is frozen, so it changes only when the setting does. */
const TABLE_CHECK_MS = 5 * 60_000;
const tableChecks = definiteCache<string | undefined>(TABLE_CHECK_MS);

/**
 * Whether the pNFT lookup table this server names is the table it must be (ours, frozen, active): undefined when it is, the
 * problem when it is not. The preflight asks before the Deposit: a bad table is otherwise found only when the Draw is built,
 * after the Player has paid for the Deposit. Throws when the chain could not be read, and that is not kept.
 */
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

/**
 * Bets ride with their Draw when this server names its market table (`PM_LOOKUP_TABLE`) and the market creator the browser
 * is built with (`NEXT_PUBLIC_PM_CREATOR`). Without either the Attestor answers `swap-unavailable` and nothing is borrowed for
 * the bet: a bet is one approval or none.
 */
function pmFromEnv(): { pm?: { creator: Address; table: Address } } {
  const creator = process.env.NEXT_PUBLIC_PM_CREATOR;
  const table = process.env.PM_LOOKUP_TABLE;
  return creator && table ? { pm: { creator: address(creator), table: address(table) } } : {};
}

/** Forgets the dependencies built from the environment; only the tests need it. */
export function resetAttestorDepsForTests() {
  deps = undefined;
  tableChecks.clear();
  lendings.clear();
  lastReportedProblem = undefined;
}

/**
 * Built once from this server's own environment; the key file is read here. The gates (who may borrow, the buyback
 * allowance check, the email store) come from the same parser the Attestor's own server uses, and a configuration that
 * does not parse stops the build, so no Draw is signed.
 */
function getDeps(keyFile: string): Promise<Deps> {
  deps ??= (async () => {
    const gate = attestorGateFromEnv(process.env);
    const { signer } = await loadSigner(keyFile);
    const built = await createAttestorDeps({
      signer,
      rpcUrl: attestorRpcUrl(),
      ccApiBase: process.env.ATTESTOR_CC_API_BASE ?? NET.ccApi,
      gate,
      ...(process.env.PNFT_LOOKUP_TABLE ? { pnftLookupTable: address(process.env.PNFT_LOOKUP_TABLE) } : {}),
      ...pmFromEnv(),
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

/** How long a yes or a no about lending is kept: it reads the chain, and a sheet asks often. */
const LENDABLE_KEPT_MS = 30_000;
const lendings = definiteCache<"yes" | "no">(LENDABLE_KEPT_MS);

class Unread extends Error {}

/**
 * Whether Draws of one kind would be signed right now, as the service answers yes, no (a definite refusal) or unknown (a
 * read that failed); yes and no are kept for a short time, unknown never, and unknown reads as false for now.
 */
async function lending(
  name: "pnft" | "legacy",
  keyFile: string,
  lendable: (deps: Deps) => Promise<"yes" | "no" | "unknown">,
): Promise<boolean> {
  try {
    const answer = await lendings.get(name, async () => {
      const result = await lendable(await getDeps(keyFile));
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

/**
 * Whether pNFT Draws would be signed right now: the gate is on, the Attestor's dependencies build (our lookup table is ours,
 * the webhook is set), the rule set is at the reviewed revision and the deployed `cc_buyback` is the tested one.
 */
const pnftLending = (keyFile: string) => lending("pnft", keyFile, pnftLendable);

/** Whether legacy NFT Draws would be signed right now: the gate is on and the deployed `cc_buyback` is the tested one. */
const legacyLending = (keyFile: string) => lending("legacy", keyFile, legacyLendable);

/**
 * The address of our pNFT lookup table when it is set and is the table it must be (ours, frozen, active), whether or not new
 * pNFT lending is open: an exit on a Loan already open needs it, and closing lending must never block a way out.
 */
async function usablePnftTable(): Promise<string | undefined> {
  const table = process.env.PNFT_LOOKUP_TABLE;
  if (!table) return undefined;
  const rpcUrl = attestorRpcUrl();
  try {
    return (await pnftTableProblem(createChain({ rpcUrl }), rpcUrl)) === undefined ? table : undefined;
  } catch {
    // The chain could not be read just now. The address is named all the same: the browser reads the table itself and the
    // Draw check compares what it finds, so a table that is not ours still fails there, and an exit is not stopped by a blip.
    return table;
  }
}

/**
 * What the sheet may offer: `pnft` is whether new pNFT loans can be made now. `pnftTable` is the address of our lookup table
 * whenever it is set and sound, independent of `pnft`: the browser has no setting of its own for it, and it needs it to give up a
 * pNFT Loan that is already open. The email field only when a store is configured and the gates parse; `borrowing` is whether
 * this server can sign a Draw at all. `legacy` is whether new legacy NFT loans can be made now: borrowing is on, the gate's legacy
 * is on, the service says the deployed `cc_buyback` is the tested one and our lookup table is usable (a legacy Settle does not
 * fit in a packet without it).
 */
export async function attestorCapabilities(): Promise<{
  email: boolean;
  borrowing: boolean;
  pnft: boolean;
  legacy: boolean;
  pnftTable?: string;
}> {
  const pnftTable = await usablePnftTable().catch(() => undefined);
  const withTable = <T extends object>(answer: T) => ({ ...answer, ...(pnftTable ? { pnftTable } : {}) });
  try {
    const gate = attestorGateFromEnv(process.env);
    const keyFile = process.env.ATTESTOR_KEY_FILE;
    const borrowing = Boolean(keyFile);
    const pnft = borrowing && gate.pnft !== "off" && (await pnftLending(keyFile as string));
    const legacy =
      borrowing &&
      gate.legacy !== "off" &&
      pnftTable !== undefined &&
      (await legacyLending(keyFile as string));
    return withTable({ email: gate.emails !== "off", borrowing, pnft, legacy });
  } catch (error) {
    // Absent or malformed settings: the sheet is told plainly that borrowing is not on, and the cause is logged once.
    if (isConfigError(error)) notConfigured(error);
    else
      console.error(
        JSON.stringify({ level: "error", event: "attestor-capabilities-failed", problem: String(error) }),
      );
    return withTable({ email: false, borrowing: false, pnft: false, legacy: false });
  }
}

export async function attestDraw(input: AttestInput): Promise<AttestResult> {
  const keyFile = process.env.ATTESTOR_KEY_FILE;
  if (!keyFile) {
    return {
      ok: false,
      kind: "unavailable",
      reason: "attestor-not-configured",
      message: "ATTESTOR_KEY_FILE is not set on this server, so no loan can be started.",
    };
  }
  let resolved: Deps;
  try {
    resolved = await getDeps(keyFile);
  } catch (error) {
    if (isConfigError(error) || error instanceof TableError) return notConfigured(error);
    return {
      ok: false,
      kind: "unavailable",
      reason: "attestor-not-configured",
      message: "The Attestor's key file could not be read, so no loan can be started.",
    };
  }
  const outcome = await serviceAttestDraw(input, resolved);
  const log = jsonLogger();
  if (!outcome.ok) {
    // Reason and totals only: never the email, the Quote or the request. One line per call.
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
    ...(outcome.swap ? { swap: { table: outcome.swap.table } } : {}),
  };
}

/** What the browser asks before the Deposit. `price` is the Card's Buyback Price in USDC base units, when the page knows it. */
export type PreflightInput = { player: string; principal: string; price?: string; card?: string };

export type PreflightResult =
  | { ok: true; totals: { outstandingPrincipal: string; forfeitedUnpaid: string; maxOutstanding: string } }
  | { ok: false; kind: "refused" | "unavailable"; reason: AttestReason; message: string };

/**
 * A dry run of the Attestor's checks that need no Loan and no Quote, through the service's own code, so the answer is the
 * one the real path gives. It signs and keeps nothing; the real path keeps every check.
 */
export async function preflight(input: PreflightInput): Promise<PreflightResult> {
  let gate: ReturnType<typeof attestorGateFromEnv>;
  try {
    gate = attestorGateFromEnv(process.env);
  } catch (error) {
    if (!isConfigError(error)) throw error;
    return notConfigured(error);
  }
  let deps: ReturnType<typeof createPreflightDeps>;
  try {
    deps = createPreflightDeps({
      rpcUrl: attestorRpcUrl(),
      gate,
      alertWebhookUrl: process.env.ALERT_WEBHOOK_URL,
    });
  } catch (error) {
    if (!isConfigError(error)) throw error;
    return notConfigured(error);
  }
  // A pNFT cannot be borrowed against with a table that is not ours: say so before the Deposit, name the real problem in the
  // operator's log, and tell the Player only that this kind of Card is not open yet.
  if ((gate.pnft !== "off" || gate.legacy !== "off") && input.card) {
    const account = await deps.chain.getAccount(address(input.card)).catch(() => null);
    if (account?.owner === TOKEN_PROGRAM_ADDRESS) {
      let problem: string | undefined;
      try {
        problem = await pnftTableProblem(deps.chain, attestorRpcUrl());
      } catch (error) {
        // The chain could not be read: that is not a verdict on the table, so nothing is kept and the Player is told to try again.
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
    // Below the attest route's level so a probing client cannot flood the log.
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
