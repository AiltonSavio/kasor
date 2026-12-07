import { rpcAttemptChain, waitForAttempt } from "@kasor/sdk";
import { type Address, address } from "@solana/kit";
import type { AttestResult } from "@/server/attestor";
import { fetchBuyback } from "../cardData";
import type { CustodyQuote } from "../cc";
import { rpc, TransactionExpired } from "../chain";
import { NETWORK } from "../config";
import type { PreflightAnswer, requestAttestedDraw } from "../draw";
import type { DrawCheck, DrawCheckDeps, ShownDraw } from "../drawCheck";
import type { FollowUpExternals } from "../followUps";
import type { FollowUps, KeptAttempt, Network } from "../followUps/port";
import type { LoanRef } from "../loanRef";
import { type CardStandard, fetchLoanForCard, type OpenLoan } from "../loans";
import { keptCustodyQuoteExpiry, type QuoteClock, realClock } from "../quoteWait";
import { saveLoanReceipt } from "../receipts";
import { ON_CHAIN_FAILURE } from "../rpcRetry";
import { type CardInfo, fetchCardInfo } from "../useYours";
import type { AppWallet } from "../wallet/types";

export type Resolved = { landed: true } | { landed: false; error: Error };

/** Everything a Borrow session reads, asks, signs and sends through. The browser's set is `browserPorts`. */
export type BorrowPorts = {
  network: Network;
  card: {
    read: (card: Address, player: Address) => Promise<CardInfo>;
    /** When this Card's buyback window ends, if Collector Crypt says. */
    windowEnd: (card: string) => Promise<Date | undefined>;
    loan: (card: Address) => Promise<OpenLoan | undefined>;
  };
  attestor: {
    preflight: (ask: {
      player: string;
      principal: bigint;
      price?: bigint;
      card?: string;
    }) => Promise<PreflightAnswer>;
    attest: (ask: Parameters<typeof requestAttestedDraw>[0]) => Promise<AttestResult>;
  };
  custody: {
    /** A Collector Crypt Quote for the Card in its Custody. */
    quote: (card: Address) => Promise<CustodyQuote>;
    /** When the Quote this browser was last handed for the Card runs out. */
    keptExpiry: (card: string, nowSecs: number) => number | undefined;
  };
  drawCheck: {
    load: (card: Address, standard: CardStandard) => Promise<DrawCheckDeps>;
    check: (transaction: string, shown: ShownDraw, deps: DrawCheckDeps) => Promise<DrawCheck>;
  };
  chain: {
    deposit: (
      wallet: AppWallet,
      card: Address,
      standard: { standard: CardStandard; ruleSet: Address | null },
    ) => Promise<unknown>;
    sign: (wallet: AppWallet, transaction: string) => Promise<Uint8Array>;
    send: (signed: Uint8Array, lastValidBlockHeight: bigint) => Promise<string>;
    /** Waits until a send whose answer was lost is known to have landed or not. */
    resolve: (attempt: KeptAttempt, signal: AbortSignal) => Promise<Resolved>;
  };
  receipts: { borrowed: (ref: LoanRef, signature: string) => void };
  clock: QuoteClock;
  /** Every follow-up's adapter, loaded when a Borrow first needs one. */
  followUps: () => Promise<FollowUps>;
};

async function windowEnd(card: string): Promise<Date | undefined> {
  try {
    const found = await fetchBuyback(card);
    return found?.available ? found.expiresAt : undefined;
  } catch {
    return undefined;
  }
}

const SETTLE_LOOK_MS = 2_000;

/** Looks until the chain decides; only the run's end (its signal) stops it. */
async function untilKnown(attempt: KeptAttempt, signal: AbortSignal, clock: QuoteClock): Promise<Resolved> {
  const decided = await waitForAttempt(attempt, rpcAttemptChain(rpc, "history"), {
    more: () => true,
    failedLooks: { most: Number.POSITIVE_INFINITY, everyMs: SETTLE_LOOK_MS },
    sleep: (ms) => clock.sleep(ms, signal),
  });
  if (decided.outcome === "landed") return { landed: true };
  if (decided.outcome === "not-landed")
    return {
      landed: false,
      error: decided.why === "expired" ? new TransactionExpired() : new Error(ON_CHAIN_FAILURE),
    };
  throw signal.reason;
}

const attestation = () => import("../draw");
const drawCheck = () => import("../drawCheck");

/**
 * The browser's ports: the app's own modules, the Player's RPC and Collector Crypt. What only a Borrow uses (asking the
 * attestor, building, checking, signing and sending its transactions, the follow-ups) is loaded on its first call, so
 * a Card's screen opens without it.
 */
export function browserPorts(
  over: Partial<BorrowPorts> & { externals?: FollowUpExternals } = {},
): BorrowPorts {
  const clock = over.clock ?? realClock;
  let adapters: Promise<FollowUps> | undefined;
  return {
    network: NETWORK,
    card: { read: (card, player) => fetchCardInfo(card, player), windowEnd, loan: fetchLoanForCard },
    attestor: {
      preflight: async (ask) => (await attestation()).askPreflight(ask),
      attest: async (ask) => (await attestation()).requestAttestedDraw(ask),
    },
    custody: {
      quote: async (card) => (await attestation()).requestCustodyQuote(card),
      keptExpiry: keptCustodyQuoteExpiry,
    },
    drawCheck: {
      load: async (card, standard) => (await drawCheck()).loadDrawCheckDeps(card, standard),
      check: async (transaction, shown, deps) =>
        (await drawCheck()).checkDrawTransaction(transaction, shown, deps),
    },
    chain: {
      deposit: async (wallet, card, standard) => (await import("../txs")).deposit(wallet, card, standard),
      sign: async (wallet, transaction) => (await attestation()).signDraw(wallet, transaction),
      send: async (signed, lastValidBlockHeight) =>
        (await attestation()).sendDraw(signed, lastValidBlockHeight),
      resolve: (attempt, signal) => untilKnown(attempt, signal, clock),
    },
    receipts: { borrowed: (ref, signature) => saveLoanReceipt(ref, "borrow", signature) },
    clock,
    followUps: () => (adapters ??= import("../followUps").then((m) => m.followUps(over.externals))),
    ...over,
  };
}

export const playerAddress = (wallet: AppWallet) => address(wallet.address);
