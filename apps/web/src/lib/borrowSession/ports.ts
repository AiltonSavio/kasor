import { rpcAttemptChain, waitForAttempt } from "@kasor/sdk";
import { type Address, address } from "@solana/kit";
import type { AttestResult } from "@/server/attestor";
import { fetchBuyback } from "../cardData";
import type { CustodyQuote } from "../cc";
import { rpc, TransactionExpired } from "../chain";
import { NETWORK } from "../config";
import {
  askPreflight,
  type PreflightAnswer,
  requestAttestedDraw,
  requestCustodyQuote,
  sendDraw,
  signDraw,
} from "../draw";
import {
  checkDrawTransaction,
  type DrawCheck,
  type DrawCheckDeps,
  loadDrawCheckDeps,
  type ShownDraw,
} from "../drawCheck";
import { type FollowUpExternals, type FollowUps, followUps } from "../followUps";
import type { KeptAttempt, Network } from "../followUps/port";
import type { LoanRef } from "../loanRef";
import { type CardStandard, fetchLoanForCard, type OpenLoan } from "../loans";
import { keptCustodyQuoteExpiry, type QuoteClock, realClock } from "../quoteWait";
import { saveLoanReceipt } from "../receipts";
import { ON_CHAIN_FAILURE } from "../rpcRetry";
import { deposit } from "../txs";
import { type CardInfo, fetchCardInfo } from "../useYours";
import type { AppWallet } from "../wallet/types";

export type Settled = { landed: true } | { landed: false; error: Error };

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
    settle: (attempt: KeptAttempt, signal: AbortSignal) => Promise<Settled>;
  };
  receipts: { borrowed: (ref: LoanRef, signature: string) => void };
  clock: QuoteClock;
  followUps: FollowUps;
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
async function settle(attempt: KeptAttempt, signal: AbortSignal, clock: QuoteClock): Promise<Settled> {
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

/** The browser's ports: the app's own modules, the Player's RPC and Collector Crypt. */
export function browserPorts(
  over: Partial<BorrowPorts> & { externals?: FollowUpExternals } = {},
): BorrowPorts {
  const clock = over.clock ?? realClock;
  return {
    network: NETWORK === "mainnet" ? "mainnet" : "devnet",
    card: { read: (card, player) => fetchCardInfo(card, player), windowEnd, loan: fetchLoanForCard },
    attestor: { preflight: (ask) => askPreflight(ask), attest: requestAttestedDraw },
    custody: { quote: requestCustodyQuote, keptExpiry: keptCustodyQuoteExpiry },
    drawCheck: { load: loadDrawCheckDeps, check: checkDrawTransaction },
    chain: {
      deposit: (wallet, card, standard) => deposit(wallet, card, standard),
      sign: signDraw,
      send: sendDraw,
      settle: (attempt, signal) => settle(attempt, signal, clock),
    },
    receipts: { borrowed: (ref, signature) => saveLoanReceipt(ref, "borrow", signature) },
    clock,
    followUps: followUps(over.externals),
    ...over,
  };
}

export const playerAddress = (wallet: AppWallet) => address(wallet.address);
