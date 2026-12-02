import {
  AUTH_RULES_PROGRAM_ADDRESS,
  CARD_MARGIN_PROGRAM_ADDRESS,
  type CollectorCryptSettleQuote,
  decodeNamedRuleSet,
  FOUNDATION_RULE_SET_ADDRESS,
  findCardMarginPda,
  findPnftMetadataAddress,
  forfeitStart,
  getForfeitLegacyInstructions,
  getForfeitLoanInstruction,
  getForfeitPnftInstructions,
  getSettleInstructions,
  getSettleLegacyInstructions,
  getSettlePnftInstructions,
  type Loan,
  LoanState,
  PNFT_SETTLE_MEMO_MAX_LEN,
  policyRentDestination,
  STANDARD_CORE,
  STANDARD_LEGACY,
  STANDARD_PNFT,
  TOKEN_METADATA_PROGRAM_ADDRESS,
} from "@card-margin/sdk";
import type { Address, Instruction, TransactionSigner } from "@solana/kit";
import { getSetComputeUnitLimitInstruction } from "@solana-program/compute-budget";
import type { CollectorCrypt, QuoteFailure } from "./cc";
import { type BotChain, TRANSACTION_TOO_LARGE } from "./chain";
import { CORE_PROGRAM, parseCoreAsset } from "./core";
import { dueSettleMessage, type EmailStore, type Mailer } from "./email";
import { QUOTE_STANDARD_LEGACY } from "./legacy-asset";
import type { Logger } from "./log";
import { checkRuleSetRevision } from "./pnft-asset";
import { readProgramHash } from "./program-hash";
import { quoteProblem } from "./quote";
import type { SettleStateStore } from "./settle-state";

/** A message waits until the Deadline is this far past, so a Settle that is about to confirm is not announced as failed. */
const NOTICE_AFTER_DEADLINE_SECS = 900;
/** A pending address whose Draw never landed is discarded after this long. */
const EMAIL_PENDING_MAX_AGE_SECS = 1_800;
/** The kinds of invalid Quote that point at how Collector Crypt signs, as opposed to one that is merely stale or empty. */
const SIGNING_PROBLEMS = new Set([
  "policy-unreadable",
  "not-signed-by-the-policy-signer",
  "signature-invalid",
  "not-for-this-custody",
]);
/** What `forfeit` uses with room: the program measured 54,000 to 79,000. */
const FORFEIT_COMPUTE_UNIT_LIMIT = 200_000;
const UNSET_TREASURY = "11111111111111111111111111111111";

export interface BotSettings {
  /** How often to look for Loans drawn since the last look. */
  discoveryIntervalSecs: number;
  /** The wait after a first failed attempt; each further failure doubles it. */
  retryBaseSecs: number;
  retryMaxSecs: number;
  /** Below this balance the Bot warns that it may not be able to pay for a Settle. */
  minBotLamports: bigint;
  /** Seconds after the Deadline before the first attempt, so the cluster's clock is surely past it. */
  deadlineSlackSecs: number;
  /**
   * After the Buyback Window ends a Settle can still succeed until a `forfeit` lands, so the Bot goes on asking at this
   * interval (a few times a day) instead of at the retry backoff.
   */
  graceRetrySecs: number;
  /** Seconds after the forfeiture time before `forfeit` is sent, so the cluster's clock is surely past it. */
  forfeitSlackSecs: number;
  /**
   * The operator's one switch for every Loan at once, unset by default: when Collector Crypt gave no Quote and no clear
   * answer (an outage, float, rate limit) this long after the forfeiture time, forfeit anyway. It never applies to the
   * causes that need a person. Never per Loan, so nobody chooses which Cards to take.
   */
  forfeitWhenUnknownAfterSecs?: number;
}

export type AlertEvent =
  | "unsettled-at-window-end"
  | "settle-failed"
  | "settle-not-confirmed"
  | "forfeit-sent"
  | "forfeit-failed"
  | "forfeit-held-unknown-quote"
  | "forfeit-held-covering-quote"
  | "loan-job-failed"
  | "email-send-unresolved"
  | "settle-state-unreadable"
  | "quote-invalid"
  | "quote-standard-unexpected"
  | "unsupported-standard"
  | "pnft-not-configured"
  | "legacy-card-frozen"
  | "transaction-too-large"
  | "card-unreadable"
  | "cc-buyback-changed"
  | "rule-set-unreadable"
  | "card-cannot-be-moved";

/** Sent to the webhook, and logged, for a Loan that needs a person's eyes. */
export interface Alert {
  event: AlertEvent;
  text: string;
  loan: Address;
  card: Address;
  player: Address;
  principal: string;
  fee: string;
  floor: string;
  deadline: number;
  windowEnd: number;
  attempts: number;
  lastReason: string;
  signature?: string;
}

export interface BotDeps {
  chain: BotChain;
  cc: CollectorCrypt;
  bot: TransactionSigner;
  logger: Logger;
  settings: BotSettings;
  /** Unix seconds. */
  now: () => number;
  /** In [0, 1): spreads the retries. */
  random: () => number;
  postAlert: (alert: Alert) => Promise<void>;
  /** Where the address a Player left at the Draw is kept; with `mailer`, one message goes out when a due Settle has not confirmed. */
  emails?: EmailStore;
  mailer?: Mailer;
  /** Where a Settle that was sent is written down before it is broadcast, so its outcome is never lost. */
  settleState: SettleStateStore;
  /**
   * Whether the chain this Bot sends to was given our own lookup table for programmable and legacy NFTs. Without it such a
   * Loan is alerted, not settled and not forfeited: neither transaction fits in a packet without the table.
   */
  pnftLookupTable: boolean;
  /**
   * Watches the Foundation rule set for Cards already in a Custody, which no Draw attempt would reveal: at each discovery the
   * Bot reads its latest revision and, when it is not `reviewedRevision` (or cannot be read), tells a person through `notify`,
   * once for each latest revision seen. Absent: nothing is watched.
   */
  ruleSetWatch?: {
    reviewedRevision: number;
    notify: (notice: { event: "rule-set-revision-unreviewed"; text: string }) => Promise<void>;
  };
  /**
   * The SHA-256 of the `cc_buyback` program the pNFT and legacy NFT Settle was tested against. The Bot reads the rent destination from
   * the policy at a fixed place, and an upgrade can change what those bytes mean without changing the account's size: while
   * the deployed program's hash differs (or has not been read yet), nothing is sent for a pNFT or legacy Loan, not even a
   * forfeiture, and a person is told. Core Loans are not affected. Absent: not checked.
   */
  ccBuybackWatch?: {
    expectedHash: string;
    notify: (notice: { event: "cc-buyback-changed"; text: string }) => Promise<void>;
  };
}

/** What the Bot needs from a Card, by its standard: a Core asset's collection, a pNFT's rule set as its Metadata names it now. */
type CardTarget =
  | { standard: typeof STANDARD_CORE; collection: Address }
  | { standard: typeof STANDARD_PNFT; ruleSet: Address | null | typeof RULE_SET_UNKNOWN }
  | { standard: typeof STANDARD_LEGACY };

/** The programs whose refusal of a transfer says something about the rule set passed to it. */
const RULE_SET_JUDGES = new Set<Address>([TOKEN_METADATA_PROGRAM_ADDRESS, AUTH_RULES_PROGRAM_ADDRESS]);

/** The Metadata's shape is not one this service can read: the rule set to pass is found by simulating. */
const RULE_SET_UNKNOWN = "unknown" as const;

/** The kind of Card Collector Crypt names in a Quote; a Quote that does not say is read as Core only where that was always so. */
const QUOTE_STANDARD: Record<number, string> = {
  [STANDARD_CORE]: "core",
  [STANDARD_PNFT]: "pnft",
  [STANDARD_LEGACY]: QUOTE_STANDARD_LEGACY,
};

/** The program's error for a legacy Card whose token account is frozen in Custody. */
const LEGACY_CARD_FROZEN = "LegacyCardFrozen";
const LEGACY_CARD_FROZEN_REASON = "legacy-card-frozen";
const legacyFrozenText = (loan: Address) =>
  `Card Margin: the Card's token account is frozen in Custody (Loan ${loan}): Token Metadata may have changed; a person must look. Nothing more is sent for it, not even a forfeiture, until then.`;

interface Tracked {
  address: Address;
  loan: Loan;
  /** The Loan number found at discovery; every step of this job is for this number only. */
  loanNumber: bigint;
  /** The window-end alert has been raised for this job. */
  alerted: boolean;
  /** The kinds of alert already raised for this job, so each is raised once. */
  raised: Map<AlertEvent, number>;
  /** A Settle that was sent and whose outcome is not known yet. Nothing else is sent for the Loan until it is resolved. */
  pendingSettle?: { signature: string; lastValidBlockHeight: bigint };
  /** Consecutive times a pass over this Loan threw; the wait before the next one grows with it. */
  failures: number;
  /** Since when the answers have been unknown without a break; any valid Quote that is not under the debt ends the run. */
  unknownSince?: number;
  /** The settle state file could not be read: a Settle may be pending, so the Loan is not forfeited until it is. */
  stateUnreadable?: boolean;
  /** When to look at this Loan next; `Infinity` once nothing more can be done for it. */
  nextAt: number;
  attempts: number;
  lastReason: string;
}

type SettleOutcome =
  | { kind: "settled" }
  /** The Quote is below what a Settle may take, or Collector Crypt refused to issue one: there is no covering Quote. */
  | { kind: "no-covering-quote"; reason: string }
  /** Collector Crypt could not be asked, so whether a Quote would cover the debt is not known. */
  | { kind: "unknown-quote"; reason: string }
  /** A covering Quote was there and the Settle failed. It is not forfeited for that: a person looks. */
  | { kind: "failed"; reason: string }
  /** The price is under the Floor before the recovery time: wait. */
  | { kind: "waiting"; reason: string; recoveryAt: number }
  /** A Settle was sent and its outcome is unknown; nothing else is sent until it is. */
  | { kind: "stopped"; reason: string };

/** Quote failures a person has to look at, as opposed to ones that clear by themselves. */
const NEEDS_A_PERSON = new Set<QuoteFailure>(["card-invalid", "not-owner", "signer-mismatch", "rejected"]);

/**
 * Settles Loans at their Deadline. State lives only in memory: the open Loans are read from the program at start and on a
 * timer, each one is then looked at when its Deadline comes and, after a failed attempt, at growing intervals until the
 * end of its Buyback Window.
 */
export class SettleBot {
  private readonly tracked = new Map<Address, Tracked>();
  private nextDiscoveryAt = Number.NEGATIVE_INFINITY;
  private started = false;

  constructor(private readonly deps: BotDeps) {}

  /** Does what is due and returns the unix time at which to call `tick` again. Never throws. */
  async tick(): Promise<number> {
    const { logger, settings } = this.deps;
    try {
      if (!this.started) {
        this.started = true;
        const after = this.deps.settings.forfeitWhenUnknownAfterSecs;
        if (after !== undefined) {
          logger.error("forfeit-when-unknown-enabled", {
            afterSecs: after,
            effect:
              "every Loan with no clear answer from Collector Crypt is forfeited this long after its forfeiture time, except the causes that need a person",
          });
        }
        if (this.deps.emails && this.deps.mailer) {
          logger.info("email-sender", { sender: this.deps.mailer.name });
          if (this.deps.mailer.name.startsWith("logging")) {
            logger.warn("email-sender-logging-only", {
              effect: "no email is sent: a due message is only recorded as logged, not sent",
            });
          }
        }
        await this.checkBalance("start");
      }
      if (this.deps.now() >= this.nextDiscoveryAt) await this.discover();
      for (const entry of [...this.tracked.values()]) {
        if (entry.nextAt <= this.deps.now()) await this.processSafely(entry);
      }
    } catch (error) {
      logger.error("tick-failed", { error: describe(error) });
    }
    let wake = this.nextDiscoveryAt;
    for (const entry of this.tracked.values()) wake = Math.min(wake, entry.nextAt);
    return Number.isFinite(wake) ? wake : this.deps.now() + settings.discoveryIntervalSecs;
  }

  /**
   * One Loan's pass. If it throws, only that Loan is affected: the others are still looked at, this one waits longer after
   * each failure (up to the retry cap), and the person hears of it once.
   */
  private async processSafely(entry: Tracked): Promise<void> {
    try {
      await this.process(entry);
      entry.failures = 0;
    } catch (error) {
      entry.failures += 1;
      const { settings } = this.deps;
      const wait = Math.min(settings.retryMaxSecs, settings.retryBaseSecs * 2 ** (entry.failures - 1));
      entry.nextAt = this.deps.now() + wait;
      this.deps.logger.error("loan-job-failed", {
        loan: entry.address,
        card: entry.loan.card,
        loanNumber: entry.loanNumber,
        failures: entry.failures,
        error: describe(error),
      });
      await this.raise(
        entry,
        "loan-job-failed",
        `Card Margin: looking at Loan ${entry.address} fails (${error instanceof Error ? error.name : "error"}). The other Loans are not affected; this one is retried with a growing wait.`,
      );
    }
  }

  /** Runs until `signal` aborts. `sleep` takes seconds. */
  async run(signal: AbortSignal, sleep: (seconds: number) => Promise<void>): Promise<void> {
    this.deps.logger.info("bot-started", { bot: this.deps.bot.address });
    while (!signal.aborted) {
      const wake = await this.tick();
      if (signal.aborted) break;
      await sleep(Math.max(1, Math.ceil(wake - this.deps.now())));
    }
    this.deps.logger.info("bot-stopped");
  }

  /** The latest revision (or "unreadable") a person was last told about, so one change is one notice. */
  private toldRevision: number | "unreadable" | undefined;

  private async watchRuleSet(): Promise<void> {
    const watch = this.deps.ruleSetWatch;
    if (!watch) return;
    const { chain, logger } = this.deps;
    let latest: number | "unreadable";
    let detail: string;
    try {
      const account = await chain.getAccount(FOUNDATION_RULE_SET_ADDRESS);
      const read = checkRuleSetRevision(FOUNDATION_RULE_SET_ADDRESS, account, watch.reviewedRevision);
      if (read.ok) {
        this.toldRevision = undefined;
        return;
      }
      detail = read.detail;
      latest = read.latest ?? "unreadable";
    } catch (error) {
      logger.warn("rule-set-watch-failed", { error: describe(error) });
      return;
    }
    if (this.toldRevision === latest) return;
    this.toldRevision = latest;
    const text = `Card Margin: the Metaplex Foundation rule set that governs every pNFT in a Custody is not at the revision we reviewed: ${detail}. Cards already held could become impossible to move; no new pNFT is lent against until it is reviewed again.`;
    logger.error("rule-set-revision-unreviewed", { reviewed: watch.reviewedRevision, latest });
    try {
      await watch.notify({ event: "rule-set-revision-unreviewed", text });
    } catch (error) {
      logger.warn("alert-not-sent", { event: "rule-set-revision-unreviewed", error: describe(error) });
    }
  }

  /** Whether the deployed `cc_buyback` is the one the pNFT and legacy Settles were tested against; undefined until it has been read. */
  private ccBuybackAsTested: boolean | undefined;
  private ccBuybackTold: string | undefined;

  private async watchCcBuyback(): Promise<void> {
    const watch = this.deps.ccBuybackWatch;
    if (!watch) return;
    const { chain, logger } = this.deps;
    let found: string;
    try {
      found = await readProgramHash((a) => chain.getAccount(a), (await chain.getConfig()).ccProgram);
    } catch (error) {
      logger.warn("cc-buyback-unreadable", { error: describe(error) });
      // Held until it has been read once; a read that fails later keeps the last answer.
      if (this.ccBuybackAsTested !== undefined) return;
      found = "unreadable";
    }
    this.ccBuybackAsTested = found === watch.expectedHash;
    if (this.ccBuybackAsTested) {
      this.ccBuybackTold = undefined;
      return;
    }
    if (this.ccBuybackTold === found) return;
    this.ccBuybackTold = found;
    logger.error("cc-buyback-changed", { expected: watch.expectedHash, found });
    const text =
      found === "unreadable"
        ? "Card Margin: the deployed cc_buyback program could not be read, so the Bot cannot tell whether it is the one the pNFT and legacy Settles were tested against. No pNFT or legacy Loan is settled or forfeited until it can."
        : `Card Margin: the deployed cc_buyback program (SHA-256 ${found}) is not the one the pNFT and legacy Settles were tested against (${watch.expectedHash}). Its policy layout may have changed. No pNFT or legacy Loan is settled or forfeited until the layout is re-checked, both Settles are re-run against it and CC_BUYBACK_PROGRAM_HASH is updated.`;
    try {
      await watch.notify({ event: "cc-buyback-changed", text });
    } catch (error) {
      logger.warn("alert-not-sent", { event: "cc-buyback-changed", error: describe(error) });
    }
  }

  private async discover(): Promise<void> {
    await this.watchCcBuyback();
    await this.watchRuleSet();
    const { chain, logger, settings } = this.deps;
    const now = this.deps.now();
    let open: { address: Address; loan: Loan }[];
    try {
      open = await chain.listDrawnLoans();
    } catch (error) {
      logger.warn("discovery-failed", { error: describe(error) });
      this.nextDiscoveryAt = now + Math.min(settings.discoveryIntervalSecs, settings.retryBaseSecs);
      return;
    }
    this.nextDiscoveryAt = now + settings.discoveryIntervalSecs;
    const seen = new Set<Address>();
    for (const { address, loan } of open) {
      seen.add(address);
      const known = this.tracked.get(address);
      if (known && known.loanNumber === loan.loanNumber) continue;
      let pending: Awaited<ReturnType<SettleStateStore["get"]>> = null;
      let unreadable = false;
      try {
        pending = await this.deps.settleState.get(loan.card, loan.loanNumber);
      } catch (error) {
        // A Settle may be pending in a file that cannot be read: the Loan is still looked after, but never forfeited.
        unreadable = true;
        logger.error("settle-state-failed", { loan: address, error: describe(error) });
      }
      this.tracked.set(address, {
        address,
        loan,
        ...(pending ? { pendingSettle: pending } : {}),
        ...(unreadable ? { stateUnreadable: true } : {}),
        loanNumber: loan.loanNumber,
        alerted: false,
        raised: new Map<AlertEvent, number>(),
        failures: 0,
        nextAt: Number(loan.deadline) + settings.deadlineSlackSecs,
        attempts: 0,
        lastReason: "none",
      });
      if (unreadable) await this.raiseUnreadable(this.tracked.get(address) as Tracked);
      logger.info("loan-discovered", {
        loan: address,
        card: loan.card,
        loanNumber: loan.loanNumber,
        standard: loan.standard,
        deadline: Number(loan.deadline),
        windowEnd: Number(loan.windowEnd),
        secondsToDeadline: Number(loan.deadline) - now,
      });
    }
    for (const [address, entry] of this.tracked) {
      if (!seen.has(address)) await this.closedByOther(entry, "no longer among the program's open Loans");
    }
    await this.reconcileEmails();
  }

  /** The Loan is gone: say how it ended, from the chain's history when that can be read. Whoever closed it, the job is finished. */
  private async closedByOther(entry: Tracked, how: string) {
    this.tracked.delete(entry.address);
    await this.forgetEmail(entry);
    await this.clearSettleState(entry);
    const fields = { loan: entry.address, card: entry.loan.card, loanNumber: entry.loanNumber };
    let exit: Awaited<ReturnType<BotChain["exitOf"]>> = null;
    try {
      exit = await this.deps.chain.exitOf(entry.address, entry.loanNumber);
    } catch (error) {
      this.deps.logger.warn("exit-lookup-failed", { ...fields, error: describe(error) });
    }
    if (exit?.kind === "forfeited") {
      this.deps.logger.info("loan-forfeited", {
        ...fields,
        signature: exit.signature,
        caller: exit.caller,
        principal: exit.principal,
        receiptBalance: exit.receiptBalance,
        receiptSwept: exit.receiptSwept,
      });
    } else if (exit?.kind === "settled" && exit.caller === this.deps.bot.address) {
      // Our own Settle, whose confirmation we had not seen.
      this.deps.logger.info("loan-settled", {
        ...fields,
        signature: exit.signature,
        price: exit.price,
        late: true,
      });
    } else if (exit?.kind === "settled") {
      this.deps.logger.info("loan-settled-by-other", {
        ...fields,
        signature: exit.signature,
        caller: exit.caller,
        price: exit.price,
      });
    } else if (exit?.kind === "reclaimed") {
      this.deps.logger.info("loan-reclaimed", { ...fields, signature: exit.signature });
    } else {
      this.deps.logger.info("loan-closed-by-other", { ...fields, how });
    }
  }

  private async stillOpen(entry: Tracked): Promise<boolean> {
    const loan = await this.deps.chain.getLoan(entry.address);
    if (!loan || loan.state !== LoanState.Drawn) {
      await this.closedByOther(entry, loan ? "the Loan is not drawn any more" : "the Loan account is gone");
      return false;
    }
    if (loan.loanNumber !== entry.loanNumber) {
      this.tracked.delete(entry.address);
      await this.forgetEmail(entry);
      this.deps.logger.warn("loan-number-changed", {
        loan: entry.address,
        card: entry.loan.card,
        expected: entry.loanNumber,
        found: loan.loanNumber,
      });
      return false;
    }
    entry.loan = loan;
    return true;
  }

  /** The time from which anyone may forfeit this Loan; never for a Loan of version 1. */
  private forfeitAt(loan: Loan): number {
    return loan.version === 3 ? Number(forfeitStart(loan.windowEnd, loan.drawnAt)) : Number.POSITIVE_INFINITY;
  }

  /** The second from which `forfeit` is sent: the forfeiture time plus the slack. */
  private forfeitSendAt(loan: Loan): number {
    return this.forfeitAt(loan) + this.deps.settings.forfeitSlackSecs;
  }

  private retryLater(entry: Tracked, reason: string) {
    const { settings } = this.deps;
    entry.attempts += 1;
    entry.lastReason = reason;
    const wait = Math.min(settings.retryMaxSecs, settings.retryBaseSecs * 2 ** (entry.attempts - 1));
    const jitter = 0.8 + 0.4 * this.deps.random();
    const now = this.deps.now();
    const windowEnd = Number(entry.loan.windowEnd);
    if (now >= windowEnd) {
      // The Grace Period: the window has ended but a Settle can still land until a `forfeit` does.
      entry.nextAt = now + settings.graceRetrySecs;
    } else {
      // Before the window ends the last look is at its end, to raise the alert there.
      entry.nextAt = Math.min(now + wait * jitter, windowEnd);
    }
    // The second at which a forfeit becomes possible is never slept through.
    const sendAt = this.forfeitSendAt(entry.loan);
    if (now < sendAt) entry.nextAt = Math.min(entry.nextAt, sendAt);
    const after = settings.forfeitWhenUnknownAfterSecs;
    if (after !== undefined && entry.unknownSince !== undefined && now < entry.unknownSince + after) {
      entry.nextAt = Math.min(entry.nextAt, entry.unknownSince + after);
    }
  }

  /** Looks at a Settle that was sent and not seen to confirm. True when it is still unknown and the Loan must wait. */
  private async pendingSettleBlocks(entry: Tracked): Promise<boolean> {
    const pending = entry.pendingSettle;
    if (!pending) return false;
    let status: "confirmed" | "failed" | "unknown" = "unknown";
    try {
      status = await this.deps.chain.signatureStatus(pending.signature, pending.lastValidBlockHeight);
    } catch (error) {
      this.deps.logger.warn("signature-status-failed", { loan: entry.address, error: describe(error) });
    }
    if (status === "failed") {
      // It never landed, or failed on chain: nothing is owed to it any more.
      this.deps.logger.info("settle-not-landed", {
        loan: entry.address,
        card: entry.loan.card,
        signature: pending.signature,
      });
      await this.clearSettleState(entry);
      return false;
    }
    this.deps.logger.warn("settle-unresolved", {
      loan: entry.address,
      card: entry.loan.card,
      signature: pending.signature,
      status,
    });
    entry.nextAt = this.deps.now() + this.deps.settings.retryBaseSecs;
    return true;
  }

  private async process(entry: Tracked): Promise<void> {
    const { chain, logger } = this.deps;
    if (!(await this.stillOpen(entry))) return;
    const loan = entry.loan;
    const now = this.deps.now();
    const deadline = Number(loan.deadline);
    const windowEnd = Number(loan.windowEnd);

    if (now >= windowEnd && !entry.alerted) await this.alert(entry);
    if (await this.pendingSettleBlocks(entry)) return;
    if (now < deadline + this.deps.settings.deadlineSlackSecs) {
      entry.nextAt = deadline + this.deps.settings.deadlineSlackSecs;
      return;
    }

    if (entry.stateUnreadable) await this.rereadSettleState(entry);
    const fields = { loan: entry.address, card: loan.card, attempt: entry.attempts + 1 };
    if (
      loan.standard !== STANDARD_CORE &&
      loan.standard !== STANDARD_PNFT &&
      loan.standard !== STANDARD_LEGACY
    ) {
      logger.error("unsupported-standard", { ...fields, standard: loan.standard });
      return this.cannotAct(
        entry,
        "unsupported-standard",
        `Card Margin: Loan ${entry.address} is of a kind of Card (${loan.standard}) this Bot does not know. Nothing is sent for it, not even a forfeiture; a person should look.`,
      );
    }
    // A pNFT or legacy NFT Loan is held whole while the deployed cc_buyback is not the tested one (the rent destination is read
    // from the policy at a fixed place). Without our own lookup table it is not held: every transaction is measured before it
    // is sent, so a Settle that does not fit fails and holds the forfeiture while its Quote covers the debt, and a forfeiture
    // that fits (a legacy one does, about 790 bytes) is still sent for a valid Quote under it. LEGACY_NFT_ENABLED is not a
    // condition: it stops new Draws only.
    const kind = loan.standard === STANDARD_PNFT ? "a programmable NFT" : "a legacy NFT";
    if (loan.standard !== STANDARD_CORE && !this.deps.pnftLookupTable) {
      logger.error("pnft-not-configured", fields);
      await this.raise(
        entry,
        "pnft-not-configured",
        `Card Margin: Loan ${entry.address} is ${kind} and this Bot has no lookup table for them (PNFT_LOOKUP_TABLE). Its Settle does not fit without it, so it is not settled until the table is set; a forfeiture that fits is still sent when it is due.`,
      );
    }
    if (loan.standard !== STANDARD_CORE && this.deps.ccBuybackWatch && !this.ccBuybackAsTested) {
      logger.error("cc-buyback-not-as-tested", fields);
      return this.cannotAct(
        entry,
        "cc-buyback-changed",
        `Card Margin: Loan ${entry.address} is ${kind} and the deployed cc_buyback is not (or not yet known to be) the program its Settle was tested against. Nothing is sent for it, not even a forfeiture, until that is settled.`,
      );
    }
    const config = await chain.getConfig();
    const target = await this.readTarget(loan);
    let outcome: SettleOutcome;
    if (!target) {
      logger.warn("card-unreadable", fields);
      entry.lastReason = "card-unreadable";
      await this.raise(
        entry,
        "card-unreadable",
        `Card Margin: the Card of Loan ${entry.address} (${loan.card}) cannot be read: its account is missing or not the kind this Bot expects. Nothing is sent for it, not even a forfeiture; it needs a look.`,
      );
      outcome = { kind: "failed", reason: "card-unreadable" };
    } else {
      outcome = await this.trySettle(entry, config, target, fields);
    }
    if (outcome.kind === "settled") return;

    // Not settled at or after the Deadline: the Player hears of it once, and a forfeit is considered.
    await this.notifyDue(entry);
    if (outcome.kind === "stopped") return;
    const noticeAt = Number(loan.deadline) + NOTICE_AFTER_DEADLINE_SECS;
    const noticeDue = now < noticeAt && (await this.messageStillDue(entry));
    entry.lastReason = outcome.reason;
    // The run of unknown answers, which the operator's switch counts: any valid Quote that is not under the debt ends it.
    if (outcome.kind === "unknown-quote") entry.unknownSince ??= now;
    else entry.unknownSince = undefined;
    if (now >= this.forfeitSendAt(loan) && target) {
      if (entry.stateUnreadable) {
        logger.warn("forfeit-held-settle-state", fields);
        this.retryLater(entry, "settle-state-unreadable");
        return;
      }
      if (outcome.kind === "no-covering-quote") return this.forfeit(entry, config, target);
      if (outcome.kind === "failed") {
        await this.raise(
          entry,
          "forfeit-held-covering-quote",
          `Card Margin: the forfeiture time of Loan ${entry.address} has passed, and a covering Quote exists whose Settle keeps failing (${outcome.reason}). It is not forfeited; a person should look.`,
        );
      }
      if (outcome.kind === "unknown-quote") {
        const { forfeitWhenUnknownAfterSecs: after } = this.deps.settings;
        const forced =
          after !== undefined &&
          !NEEDS_A_PERSON.has(outcome.reason as QuoteFailure) &&
          !outcome.reason.startsWith("quote-invalid") &&
          entry.unknownSince !== undefined &&
          now - entry.unknownSince >= after;
        if (forced) return this.forfeit(entry, config, target);
        logger.warn("forfeit-held-unknown-quote", { ...fields, cause: outcome.reason });
        await this.raise(
          entry,
          "forfeit-held-unknown-quote",
          `Card Margin: the forfeiture time of Loan ${entry.address} has passed and Collector Crypt gave no clear answer about buying the Card back (${outcome.reason}). It is not forfeited: that needs a clear refusal, or the operator's switch.`,
          undefined,
          86_400,
        );
      }
    }
    this.retryLater(entry, outcome.reason);
    if (outcome.kind === "waiting") entry.nextAt = Math.min(entry.nextAt, outcome.recoveryAt);
    if (noticeDue) entry.nextAt = Math.min(entry.nextAt, noticeAt);
  }

  /** One attempt to settle: ask for a Quote for the Custody and send the Settle when it covers what the rules require. */
  private async trySettle(
    entry: Tracked,
    config: Awaited<ReturnType<BotChain["getConfig"]>>,
    target: CardTarget,
    fields: { loan: Address; card: Address; attempt: number },
  ): Promise<SettleOutcome> {
    const { chain, cc, logger } = this.deps;
    const loan = entry.loan;
    const now = this.deps.now();
    const [custody] = await findCardMarginPda("custody", loan.card);
    const outcome = await cc.requestQuote({
      card: loan.card,
      custody,
      sellerProgram: CARD_MARGIN_PROGRAM_ADDRESS,
    });
    if (outcome.kind === "unavailable") {
      const detail = { ...fields, cause: outcome.cause, status: outcome.status, detail: outcome.detail };
      if (NEEDS_A_PERSON.has(outcome.cause)) logger.error("quote-unavailable", detail);
      else logger.warn("quote-unavailable", detail);
      // No answer that is a Quote is not an answer that Collector Crypt will not buy: float, a refusal by its edge, a
      // changed route, a signer rotation, an outage. Only a real Quote under the debt says that.
      return { kind: "unknown-quote", reason: outcome.cause };
    }
    const quote: CollectorCryptSettleQuote = outcome.quote;
    // The Quote's `standard` is not covered by its signature and no pNFT Quote from Collector Crypt has been recorded: what
    // the Bot acts on is the Loan's standard and the signed fields below. A Quote that says something else is told to a
    // person once, under its own alert kind, and is otherwise handled like any other.
    const said = (quote as { standard?: unknown }).standard;
    const wanted = QUOTE_STANDARD[loan.standard];
    if (loan.standard === STANDARD_PNFT ? said !== wanted : said !== undefined && said !== wanted) {
      logger.warn("quote-standard-unexpected", { ...fields, loanStandard: wanted, quoteStandard: said });
      await this.raise(
        entry,
        "quote-standard-unexpected",
        `Card Margin: Collector Crypt's Quote for Loan ${entry.address} says it is for "${String(said)}" and the Loan's Card is "${wanted}". The Bot goes by the Loan and the Quote's signed fields; this is the first Quote seen with this difference and needs a look.`,
      );
    }
    // Only a Quote that could have been settled on says anything: it names this Custody and Card, is signed by the policy's
    // quote signer, has not expired and has a price. Anything else is not an answer, so it never leads to a forfeit.
    let policyData: Uint8Array | null = null;
    try {
      const policy = await chain.getAccount(config.ccPolicy);
      policyData = policy && policy.owner === config.ccProgram ? policy.data : null;
    } catch {
      policyData = null;
    }
    const problem = await quoteProblem(quote, {
      ccProgram: config.ccProgram,
      usdcMint: config.usdcMint,
      custody,
      card: loan.card,
      policyData,
      now,
    });
    const price = BigInt(quote.price);
    const debt = loan.principal + loan.fee;
    if (problem) {
      logger.warn("quote-invalid", { ...fields, problem, price: quote.price });
      // A Quote that names another signer, another Custody or an unreadable policy may mean Collector Crypt changed how it
      // signs: a person is told at the first one, not at the forfeiture time.
      if (SIGNING_PROBLEMS.has(problem)) {
        entry.lastReason = `quote-invalid:${problem}`;
        await this.raise(
          entry,
          "quote-invalid",
          `Card Margin: a Quote for Loan ${entry.address} could not be validated (${problem}). If its price covers the debt the Bot still settles on it, because cc_buyback checks the Quote itself; a Quote below the debt is not treated as a refusal.`,
        );
      }
      // Below the debt it says nothing about whether Collector Crypt will buy: unknown, never a forfeit. At or above the debt
      // the Settle goes ahead as before, since `cc_buyback` verifies the Quote and the payout rule checks the USDC received.
      if (price < debt) return { kind: "unknown-quote", reason: `quote-invalid:${problem}` };
    }
    const recovering = now >= Number(loan.recoveryAt);
    if (price < loan.floor) {
      // From the recovery time anyone may settle at any price that covers the debt; before it only at the Floor or more.
      if (!recovering) {
        logger.warn("price-below-floor", { ...fields, price: quote.price, floor: loan.floor, recovering });
        return { kind: "waiting", reason: "price-below-floor", recoveryAt: Number(loan.recoveryAt) };
      }
      if (price < debt) {
        logger.warn("price-below-debt", { ...fields, price: quote.price, debt });
        return { kind: "no-covering-quote", reason: "price-below-debt" };
      }
    }

    let instructions: Instruction[];
    if (target.standard !== STANDARD_CORE) {
      // The key `cc_buyback` wants the emptied token account's rent sent to is read from the policy at every sale.
      let rentDestination: Address;
      try {
        if (!policyData) throw new Error("the policy account could not be read");
        rentDestination = policyRentDestination(policyData);
      } catch (error) {
        logger.warn("policy-unreadable", { ...fields, error: describe(error) });
        await this.raise(
          entry,
          "settle-failed",
          `Card Margin: the Settle of Loan ${entry.address} cannot be built: Collector Crypt's policy account cannot be read for the rent destination (${describe(error)}). It is not forfeited for that; it needs a look.`,
        );
        return { kind: "failed", reason: "policy-unreadable" };
      }
      // The SDK refuses to build a pNFT Settle whose memo is over the program's bound, and a Settle that cannot be built is
      // not a reason to forfeit: it needs a look.
      if (new TextEncoder().encode(quote.memo).length > PNFT_SETTLE_MEMO_MAX_LEN) {
        logger.warn("quote-memo-too-long", { ...fields, bytes: new TextEncoder().encode(quote.memo).length });
        await this.raise(
          entry,
          "settle-failed",
          `Card Margin: the Settle of Loan ${entry.address} cannot be built: Collector Crypt's Quote has a memo over ${PNFT_SETTLE_MEMO_MAX_LEN} bytes, which a pNFT or legacy Settle refuses. Nothing is sent and it is not forfeited for that; it needs a look.`,
        );
        return { kind: "failed", reason: "quote-memo-too-long" };
      }
      if (target.standard === STANDARD_LEGACY) {
        instructions = await getSettleLegacyInstructions({
          caller: this.deps.bot,
          payer: this.deps.bot,
          player: loan.player,
          card: loan.card,
          ccPolicy: config.ccPolicy,
          rentDestination,
          usdcMint: config.usdcMint,
          expectedLoanNumber: entry.loanNumber,
          quote,
        });
      } else {
        const found = await this.ruleSetFor(entry, target.ruleSet, (ruleSet) =>
          getSettlePnftInstructions({
            caller: this.deps.bot,
            payer: this.deps.bot,
            player: loan.player,
            card: loan.card,
            ruleSet,
            ccPolicy: config.ccPolicy,
            rentDestination,
            usdcMint: config.usdcMint,
            expectedLoanNumber: entry.loanNumber,
            quote,
          }),
        );
        if (!found) return { kind: "failed", reason: "rule-set-unusable" };
        instructions = found;
      }
    } else {
      instructions = await getSettleInstructions({
        caller: this.deps.bot,
        player: loan.player,
        card: loan.card,
        collection: target.collection,
        ccPolicy: config.ccPolicy,
        usdcMint: config.usdcMint,
        expectedLoanNumber: entry.loanNumber,
        quote,
      });
    }
    const result = await this.sendSettle(entry, instructions, target.standard);
    if (result.ok) {
      this.tracked.delete(entry.address);
      await this.forgetEmail(entry);
      await this.clearSettleState(entry);
      logger.info("loan-settled", {
        ...fields,
        signature: result.signature,
        price: quote.price,
        floor: loan.floor,
        recovering: price < loan.floor,
      });
      return { kind: "settled" };
    }
    if (!result.uncertain) await this.clearSettleState(entry);
    if (result.uncertain) {
      entry.pendingSettle = result.uncertain;
      logger.warn("settle-not-confirmed", {
        ...fields,
        signature: result.uncertain.signature,
        error: result.error,
      });
      await this.raise(
        entry,
        "settle-not-confirmed",
        `Card Margin: a Settle of Loan ${entry.address} was sent (signature ${result.uncertain.signature}) and has not been seen to confirm. No forfeit is sent for it until that is known.`,
        result.uncertain.signature,
      );
      entry.nextAt = now + this.deps.settings.retryBaseSecs;
      return { kind: "stopped", reason: "settle-not-confirmed" };
    }
    if (!(await this.stillOpen(entry))) return { kind: "settled" };
    logger.warn("settle-failed", { ...fields, error: result.error, programError: result.programError });
    if (result.programError === LEGACY_CARD_FROZEN) {
      // A frozen token account in Custody means Token Metadata changed the Card. Sending again changes nothing, and a
      // forfeiture would be refused the same way: one alert, a look again in an hour, nothing else sent.
      entry.lastReason = LEGACY_CARD_FROZEN_REASON;
      await this.raise(entry, "legacy-card-frozen", legacyFrozenText(entry.address));
      entry.nextAt = now + Math.min(this.deps.settings.graceRetrySecs, 3_600);
      return { kind: "stopped", reason: LEGACY_CARD_FROZEN_REASON };
    }
    await this.checkBalance("after-failed-send");
    const reason = `settle-failed${result.programError ? `:${result.programError}` : ""}`;
    const tooLarge = result.programError === TRANSACTION_TOO_LARGE;
    await this.raise(
      entry,
      tooLarge ? "transaction-too-large" : "settle-failed",
      tooLarge
        ? `Card Margin: the Settle of Loan ${entry.address} does not fit in one transaction (${result.error}) and was not sent. It is not forfeited for that; it needs a look.`
        : `Card Margin: the Settle of Loan ${entry.address} failed with a covering Quote (${reason}). It is not forfeited for that; it needs a look.`,
    );
    return { kind: "failed", reason };
  }

  /**
   * Sends a Settle, with its signature written to disk first. If anything goes wrong after the broadcast, such as an RPC
   * error while waiting for the confirmation, the outcome is unknown, not lost: the written signature is what is asked
   * about later, and nothing else is sent for the Loan until it is known.
   */
  private async sendSettle(entry: Tracked, instructions: Instruction[], standard: number) {
    const { chain, settleState } = this.deps;
    try {
      return await chain.send({
        feePayer: this.deps.bot,
        instructions,
        standard,
        beforeBroadcast: async (pending) => {
          await settleState.put(entry.loan.card, entry.loanNumber, pending);
          entry.pendingSettle = pending;
        },
      });
    } catch (error) {
      if (entry.pendingSettle) {
        return { ok: false as const, error: describe(error), uncertain: entry.pendingSettle };
      }
      throw error;
    }
  }

  /**
   * What the exit instructions need from the Card, by its standard: a Core asset's collection, or the rule set a pNFT's
   * Metadata names right now. Whatever the Metadata names is passed, so Token Metadata decides whether the transfer is
   * allowed; the allow-list is the Attestor's, at the Draw. `null` when the account cannot be read.
   */
  private async readTarget(loan: Loan): Promise<CardTarget | null> {
    const { chain } = this.deps;
    if (loan.standard === STANDARD_PNFT) {
      const metadata = await chain.getAccount(await findPnftMetadataAddress(loan.card));
      if (!metadata || metadata.owner !== TOKEN_METADATA_PROGRAM_ADDRESS) return null;
      // The program's lenient reader, not the strict one the Attestor uses at a Draw: a Metadata this reader cannot place
      // (a field Metaplex added later) must not stop the Card's exit.
      const named = decodeNamedRuleSet(metadata.data);
      if (named.kind === "unknown") {
        // The program passes whatever rule set it is given and Token Metadata decides: before sending, the Bot tries the
        // Foundation's, then none (see `ruleSetFor`).
        this.deps.logger.warn("rule-set-unreadable", { loan: loan.card });
        return { standard: STANDARD_PNFT, ruleSet: RULE_SET_UNKNOWN };
      }
      return { standard: STANDARD_PNFT, ruleSet: named.kind === "some" ? named.key : null };
    }
    if (loan.standard === STANDARD_LEGACY) {
      // The exits read little: Token Metadata checks the Card and the program the Custody's token account. The Bot needs only
      // to know there is a Metadata, so a Card that was burned shows as unreadable instead of as a failed send.
      const metadata = await chain.getAccount(await findPnftMetadataAddress(loan.card));
      return metadata && metadata.owner === TOKEN_METADATA_PROGRAM_ADDRESS
        ? { standard: STANDARD_LEGACY }
        : null;
    }
    const card = await chain.getAccount(loan.card);
    const asset = card?.owner === CORE_PROGRAM ? parseCoreAsset(card.data) : null;
    return asset ? { standard: STANDARD_CORE, collection: asset.collection } : null;
  }

  /**
   * The instructions for a pNFT exit. When the Metadata names a rule set, that one is passed. When its shape could not be read
   * the Bot cannot know which to pass: it alerts once, simulates with the Foundation rule set and then with none, and
   * returns whichever Token Metadata accepts. When neither is accepted it alerts that the Card cannot be moved and returns
   * null, so nothing is sent.
   */
  private async ruleSetFor(
    entry: Tracked,
    named: Address | null | typeof RULE_SET_UNKNOWN,
    build: (ruleSet: Address | null) => Promise<Instruction[]>,
  ): Promise<Instruction[] | null> {
    if (named !== RULE_SET_UNKNOWN) return build(named);
    const { chain, logger } = this.deps;
    const fields = { loan: entry.address, card: entry.loan.card };
    await this.raise(
      entry,
      "rule-set-unreadable",
      `Card Margin: the Metadata of Card ${entry.loan.card} (Loan ${entry.address}) has a shape this Bot cannot read, so it does not know which rule set the Card names. It tries the Foundation rule set and then none, and sends only what simulates cleanly.`,
    );
    const failures: string[] = [];
    let foundation: Instruction[] | null = null;
    for (const ruleSet of [FOUNDATION_RULE_SET_ADDRESS, null]) {
      const instructions = await build(ruleSet);
      foundation ??= instructions;
      const result = await chain.simulate({ feePayer: this.deps.bot, instructions, standard: STANDARD_PNFT });
      if (result.ok) {
        logger.info("rule-set-found-by-simulation", { ...fields, ruleSet });
        return instructions;
      }
      // Only Token Metadata or Auth Rules refusing says something about the rule set. Anything else (Collector Crypt's
      // program, our own, the RPC) is an ordinary failure, handled where a send of these instructions fails.
      if (!result.failedProgram || !RULE_SET_JUDGES.has(result.failedProgram)) {
        logger.warn("simulation-failed-elsewhere", {
          ...fields,
          error: result.error,
          failedProgram: result.failedProgram,
        });
        return foundation;
      }
      failures.push(`${ruleSet ?? "no rule set"}: ${result.programError ?? result.error}`);
    }
    logger.error("card-cannot-be-moved", { ...fields, failures });
    entry.lastReason = "card-cannot-be-moved";
    await this.raise(
      entry,
      "card-cannot-be-moved",
      `Card Margin: Card ${entry.loan.card} (Loan ${entry.address}) cannot be moved: neither the Foundation rule set nor none simulates cleanly (${failures.join("; ")}). Nothing is sent for it; it needs a look.`,
    );
    return null;
  }

  /** A Loan the Bot cannot act on at all: one alert, a look again in an hour, nothing sent. */
  private async cannotAct(entry: Tracked, event: AlertEvent, text: string): Promise<void> {
    entry.lastReason = event;
    await this.raise(entry, event, text);
    entry.nextAt = this.deps.now() + Math.min(this.deps.settings.graceRetrySecs, 3_600);
  }

  private async clearSettleState(entry: Tracked): Promise<void> {
    entry.pendingSettle = undefined;
    try {
      await this.deps.settleState.delete(entry.loan.card, entry.loanNumber);
    } catch (error) {
      this.deps.logger.warn("settle-state-failed", { loan: entry.address, error: describe(error) });
    }
  }

  private async raiseUnreadable(entry: Tracked): Promise<void> {
    await this.raise(
      entry,
      "settle-state-unreadable",
      `Card Margin: the file that says whether a Settle of Loan ${entry.address} is pending cannot be read. The Loan is not forfeited until a person repairs or removes it.`,
    );
  }

  /** Reads the settle state again after it could not be read: the block ends the moment the file reads. */
  private async rereadSettleState(entry: Tracked): Promise<void> {
    try {
      const pending = await this.deps.settleState.get(entry.loan.card, entry.loanNumber);
      entry.stateUnreadable = false;
      entry.pendingSettle = pending ?? undefined;
    } catch {
      await this.raiseUnreadable(entry);
    }
  }

  /** Sends `forfeit` for a Loan nothing could settle. Anyone may; the Card goes to the Config's Treasury, never to the Bot. */
  private async forfeit(
    entry: Tracked,
    config: Awaited<ReturnType<BotChain["getConfig"]>>,
    target: CardTarget,
  ) {
    const { chain, logger, settings } = this.deps;
    const loan = entry.loan;
    const now = this.deps.now();
    const fields = { loan: entry.address, card: loan.card, loanNumber: entry.loanNumber };
    const retryAt = now + Math.min(settings.graceRetrySecs, 3_600);
    const fail = async (error: string, programError?: string) => {
      if (programError === "ForfeitNotOpen") {
        // The cluster's clock is not there yet: not a failure, one more try in a minute.
        logger.info("forfeit-not-open-yet", fields);
        entry.nextAt = now + 60;
        return;
      }
      logger.error("forfeit-failed", { ...fields, error, programError });
      if (programError === LEGACY_CARD_FROZEN) {
        entry.lastReason = LEGACY_CARD_FROZEN_REASON;
        await this.raise(entry, "legacy-card-frozen", legacyFrozenText(entry.address));
        entry.nextAt = retryAt;
        return;
      }
      await this.raise(
        entry,
        programError === TRANSACTION_TOO_LARGE ? "transaction-too-large" : "forfeit-failed",
        programError === TRANSACTION_TOO_LARGE
          ? `Card Margin: the forfeiture of Loan ${entry.address} (Card ${loan.card}) does not fit in one transaction (${error}) and was not sent. It is tried again later.`
          : `Card Margin: forfeiting Loan ${entry.address} (Card ${loan.card}) failed: ${programError ?? error}. Nothing changed; it is tried again later.`,
      );
      entry.nextAt = retryAt;
    };
    if (config.treasury === UNSET_TREASURY) return fail("the Config names no Treasury", "TreasuryNotSet");
    let instructions: Instruction[] | null;
    if (target.standard === STANDARD_LEGACY) {
      instructions = await getForfeitLegacyInstructions({
        caller: this.deps.bot,
        player: loan.player,
        card: loan.card,
        treasury: config.treasury,
        usdcMint: config.usdcMint,
        expectedLoanNumber: entry.loanNumber,
      });
    } else if (target.standard === STANDARD_PNFT) {
      instructions = await this.ruleSetFor(entry, target.ruleSet, (ruleSet) =>
        getForfeitPnftInstructions({
          caller: this.deps.bot,
          player: loan.player,
          card: loan.card,
          treasury: config.treasury,
          ruleSet,
          usdcMint: config.usdcMint,
          expectedLoanNumber: entry.loanNumber,
        }),
      );
    } else {
      instructions = [
        getSetComputeUnitLimitInstruction({ units: FORFEIT_COMPUTE_UNIT_LIMIT }),
        await getForfeitLoanInstruction({
          caller: this.deps.bot,
          player: loan.player,
          card: loan.card,
          collection: target.collection,
          treasury: config.treasury,
          usdcMint: config.usdcMint,
          expectedLoanNumber: entry.loanNumber,
        }),
      ];
    }
    if (!instructions) {
      entry.nextAt = retryAt;
      return;
    }
    const result = await chain.send({ feePayer: this.deps.bot, instructions, standard: target.standard });
    if (result.ok) {
      this.tracked.delete(entry.address);
      await this.forgetEmail(entry);
      await this.clearSettleState(entry);
      logger.info("loan-forfeit-sent", { ...fields, signature: result.signature, treasury: config.treasury });
      await this.raise(
        entry,
        "forfeit-sent",
        `Card Margin: Loan ${entry.address} (Card ${loan.card}) was forfeited to the Treasury (signature ${result.signature}).`,
        result.signature,
      );
      return;
    }
    // It may have landed after all, or someone else forfeited, settled or reclaimed first.
    if (!(await this.stillOpen(entry))) return;
    await fail(result.error, result.programError);
  }

  /** True when a message is still to be sent for this Loan: an active address, nothing sent, logged or in doubt yet. */
  private async messageStillDue(entry: Tracked): Promise<boolean> {
    const { emails } = this.deps;
    if (!emails || !this.deps.mailer || entry.loan.version !== 3) return false;
    try {
      const record = await emails.get(entry.loan.card, entry.loanNumber);
      return (
        !!record &&
        record.notifiedAt === undefined &&
        record.loggedAt === undefined &&
        record.sendingAt === undefined
      );
    } catch {
      return false;
    }
  }

  /**
   * The one message to the address left at the Draw: sent only when the Deadline is at least 15 minutes past and the Loan
   * is still open, and never twice. A marker is written before the send; a marker with no result means the send may have
   * happened, so it is not repeated and a person is told.
   */
  private async notifyDue(entry: Tracked): Promise<void> {
    const { emails, mailer, logger } = this.deps;
    const loan = entry.loan;
    if (!emails || !mailer || loan.version !== 3) return;
    const now = Math.floor(this.deps.now());
    if (now < Number(loan.deadline) + NOTICE_AFTER_DEADLINE_SECS) return;
    let record: Awaited<ReturnType<EmailStore["get"]>>;
    try {
      record = await emails.get(loan.card, entry.loanNumber);
    } catch (error) {
      logger.warn("email-store-failed", { loan: entry.address, error: describe(error) });
      return;
    }
    if (!record || record.notifiedAt !== undefined || record.loggedAt !== undefined) return;
    const unresolved = async () =>
      this.raise(
        entry,
        "email-send-unresolved",
        `Card Margin: the one message for Loan ${entry.address} may or may not have been sent; it is not sent again.`,
      );
    if (record.sendingAt !== undefined) return unresolved();
    try {
      await emails.update({ ...record, sendingAt: now });
    } catch (error) {
      logger.warn("email-store-failed", { loan: entry.address, error: describe(error) });
      return;
    }
    const owed = loan.principal + loan.fee;
    const usdc = `${owed / 1_000_000n}.${((owed % 1_000_000n) / 10_000n).toString().padStart(2, "0")}`;
    const message = dueSettleMessage({
      owedUsdc: usdc,
      forfeitDate: new Date(this.forfeitAt(loan) * 1_000),
      card: `Card ${loan.card}`,
    });
    let delivered: boolean;
    try {
      ({ delivered } = await mailer.send({ to: record.email, ...message }));
    } catch (error) {
      // The error's text may carry the address; only its kind is logged. The marker stays: it is not sent again.
      logger.warn("email-failed", {
        loan: entry.address,
        card: loan.card,
        error: error instanceof Error ? error.name : "unknown",
      });
      return unresolved();
    }
    try {
      await emails.update({
        ...record,
        sendingAt: now,
        ...(delivered ? { notifiedAt: now } : { loggedAt: now }),
      });
    } catch (error) {
      logger.warn("email-store-failed", { loan: entry.address, error: describe(error) });
      return;
    }
    const fields = { loan: entry.address, card: loan.card, loanNumber: entry.loanNumber };
    if (delivered) logger.info("email-sent", fields);
    else logger.warn("email-not-sent", { ...fields, mailer: mailer.name, reason: "the sender only logs" });
  }

  /** The address is kept for one Loan only: gone when the Loan closes, however it closes. */
  private async forgetEmail(entry: Tracked): Promise<void> {
    try {
      await this.deps.emails?.deleteLoan(entry.loan.card, entry.loanNumber);
    } catch (error) {
      this.deps.logger.warn("email-store-failed", { loan: entry.address, error: describe(error) });
    }
  }

  /**
   * Keeps the email store true to the chain. A pending address becomes active only when the Attestor's signature it was
   * kept under is found in a transaction that landed for that Loan; a pending address whose Loan was drawn by anything else,
   * or was never drawn within half an hour, is deleted, and so is any address whose Loan is gone or has another number.
   */
  private async reconcileEmails(): Promise<void> {
    const { emails, chain, logger } = this.deps;
    if (!emails) return;
    let records: Awaited<ReturnType<EmailStore["list"]>>;
    try {
      records = await emails.list();
    } catch (error) {
      logger.warn("email-store-failed", { error: describe(error) });
      return;
    }
    const now = this.deps.now();
    for (const record of records) {
      try {
        const [loanAddress] = await findCardMarginPda("loan", record.card);
        const loan = await chain.getLoan(loanAddress);
        if (!loan || loan.loanNumber !== record.loanNumber) {
          await emails.delete(record);
        } else if (record.state === "pending") {
          if (loan.state === LoanState.Drawn) {
            if (await chain.findAttestedDraw(loanAddress, record.attestorSignature)) {
              await emails.activate(record.card, record.loanNumber, record.attestorSignature);
              logger.info("email-activated", {
                loan: loanAddress,
                card: record.card,
                loanNumber: record.loanNumber,
              });
            } else {
              await emails.delete(record);
            }
          } else if (now - record.createdAt > EMAIL_PENDING_MAX_AGE_SECS) {
            await emails.delete(record);
          }
        }
      } catch (error) {
        logger.warn("email-store-failed", { card: record.card, error: describe(error) });
      }
    }
  }

  /** Raises an alert once per job, or at most once every `every` seconds when that is given. */
  private async raise(
    entry: Tracked,
    event: AlertEvent,
    text: string,
    signature?: string,
    every?: number,
  ): Promise<void> {
    const now = this.deps.now();
    const last = entry.raised.get(event);
    if (last !== undefined && (every === undefined || now - last < every)) return;
    entry.raised.set(event, now);
    const { loan } = entry;
    const alert: Alert = {
      event,
      text,
      loan: entry.address,
      card: loan.card,
      player: loan.player,
      principal: loan.principal.toString(),
      fee: loan.fee.toString(),
      floor: loan.floor.toString(),
      deadline: Number(loan.deadline),
      windowEnd: Number(loan.windowEnd),
      attempts: entry.attempts,
      lastReason: entry.lastReason,
      ...(signature ? { signature } : {}),
    };
    // The window-end alert keeps its own log name; the others are logged where they happen and here as raised.
    this.deps.logger.error(event === "unsettled-at-window-end" ? event : "alert-raised", { ...alert });
    try {
      await this.deps.postAlert(alert);
    } catch (error) {
      this.deps.logger.error("alert-delivery-failed", { loan: entry.address, error: describe(error) });
    }
  }

  private async alert(entry: Tracked): Promise<void> {
    entry.alerted = true;
    await this.raise(
      entry,
      "unsettled-at-window-end",
      `Card Margin: Loan ${entry.address} (Card ${entry.loan.card}) was not settled before the end of its Buyback Window. Last reason: ${entry.lastReason}.`,
    );
  }

  private async checkBalance(when: string) {
    try {
      const balance = await this.deps.chain.getBalance(this.deps.bot.address);
      if (balance < this.deps.settings.minBotLamports) {
        this.deps.logger.warn("bot-balance-low", {
          bot: this.deps.bot.address,
          lamports: balance,
          minimum: this.deps.settings.minBotLamports,
          when,
        });
      }
    } catch (error) {
      this.deps.logger.warn("balance-check-failed", { error: describe(error) });
    }
  }
}

function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
