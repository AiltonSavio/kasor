import {
  type BuiltExit,
  buildExit,
  type CollectorCryptSettleQuote,
  type Config,
  type ExitCard,
  type ExitRefusal,
  type ExitResult,
  FOUNDATION_RULE_SET_ADDRESS,
  findKasorPda,
  KASOR_PROGRAM_ADDRESS,
  type Loan,
  LoanState,
  readExitCard,
  signExit,
} from "@kasor/sdk";
import type { Address, TransactionPartialSigner } from "@solana/kit";
import {
  type Alert,
  type AlertEvent,
  alertOf,
  type BotSettings,
  decide,
  type ForfeitAttempt,
  type ForfeitBuild,
  forfeitAt,
  type Known,
  type LoanTracking,
  type Read,
  type RuleSetGuess,
  type SettleAttempt,
  type SettleBuild,
  settleStateUnreadableText,
  type Tell,
} from "./bot-decision";
import type { CollectorCrypt } from "./cc";
import {
  type BotChain,
  PACKET_LIMIT,
  programErrorName,
  type SendResult,
  TRANSACTION_TOO_LARGE,
} from "./chain";
import { dueSettleMessage, type EmailStore, type Mailer } from "./email";
import type { Logger } from "./log";
import { checkRuleSetRevision } from "./pnft-asset";
import { readProgramHash } from "./program-hash";
import { quoteProblem } from "./quote";
import type { SettleStateStore } from "./settle-state";

const EMAIL_PENDING_MAX_AGE_SECS = 1_800;
/** How often Loans never drawn are looked through for a Lost compressed Card to close. */
const LOST_SWEEP_SECS = 3_600;

export type { Alert, AlertEvent, BotSettings } from "./bot-decision";

export interface BotDeps {
  chain: BotChain;
  cc: CollectorCrypt;
  bot: TransactionPartialSigner;
  buildExit?: typeof buildExit;
  logger: Logger;
  settings: BotSettings;
  now: () => number;
  random: () => number;
  postAlert: (alert: Alert) => Promise<void>;
  emails?: EmailStore;
  mailer?: Mailer;
  settleState: SettleStateStore;
  pnftLookupTable: boolean;
  /** The Bot was started with our compressed table: without it a compressed Settle does not fit. */
  compressedLookupTable?: boolean;
  ruleSetWatch?: {
    reviewedRevision: number;
    notify: (notice: { event: "rule-set-revision-unreviewed"; text: string }) => Promise<void>;
  };
  ccBuybackWatch?: {
    expectedHash: string;
    notify: (notice: { event: "cc-buyback-changed"; text: string }) => Promise<void>;
  };
}

interface Tracked {
  address: Address;
  loan: Loan;
  loanNumber: bigint;
  raised: Map<AlertEvent, number>;
  pendingSettle?: { signature: string; lastValidBlockHeight: bigint };
  failures: number;
  stateUnreadable?: boolean;
  tracking: LoanTracking;
}

export class SettleBot {
  private readonly tracked = new Map<Address, Tracked>();
  private nextDiscoveryAt = Number.NEGATIVE_INFINITY;
  private nextLostSweepAt = Number.NEGATIVE_INFINITY;
  private started = false;

  constructor(private readonly deps: BotDeps) {}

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
      if (this.deps.now() >= this.nextLostSweepAt) await this.closeLostUndrawn();
      for (const entry of [...this.tracked.values()]) {
        if (entry.tracking.nextAt <= this.deps.now()) await this.processSafely(entry);
      }
    } catch (error) {
      logger.error("tick-failed", { error: describe(error) });
    }
    let wake = Math.min(this.nextDiscoveryAt, this.nextLostSweepAt);
    for (const entry of this.tracked.values()) wake = Math.min(wake, entry.tracking.nextAt);
    return Number.isFinite(wake) ? wake : this.deps.now() + settings.discoveryIntervalSecs;
  }

  private async processSafely(entry: Tracked): Promise<void> {
    try {
      await this.process(entry);
      entry.failures = 0;
    } catch (error) {
      entry.failures += 1;
      const { settings } = this.deps;
      const wait = Math.min(settings.retryMaxSecs, settings.retryBaseSecs * 2 ** (entry.failures - 1));
      entry.tracking = { ...entry.tracking, nextAt: this.deps.now() + wait };
      this.deps.logger.error("loan-job-failed", {
        loan: entry.address,
        card: entry.loan.card,
        loanNumber: entry.loanNumber,
        failures: entry.failures,
        error: describe(error),
      });
      await this.raise(
        entry,
        alertOf(
          entry,
          entry.tracking,
          "loan-job-failed",
          `Kasor: looking at Loan ${entry.address} fails (${error instanceof Error ? error.name : "error"}). The other Loans are not affected; this one is retried with a growing wait.`,
        ),
      );
    }
  }

  async run(signal: AbortSignal, sleep: (seconds: number) => Promise<void>): Promise<void> {
    this.deps.logger.info("bot-started", { bot: this.deps.bot.address });
    while (!signal.aborted) {
      const wake = await this.tick();
      if (signal.aborted) break;
      await sleep(Math.max(1, Math.ceil(wake - this.deps.now())));
    }
    this.deps.logger.info("bot-stopped");
  }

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
    const text = `Kasor: the Metaplex Foundation rule set that governs every pNFT in a Custody is not at the revision we reviewed: ${detail}. Cards already held could become impossible to move; no new pNFT is lent against until it is reviewed again.`;
    logger.error("rule-set-revision-unreviewed", { reviewed: watch.reviewedRevision, latest });
    try {
      await watch.notify({ event: "rule-set-revision-unreviewed", text });
    } catch (error) {
      logger.warn("alert-not-sent", { event: "rule-set-revision-unreviewed", error: describe(error) });
    }
  }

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
        ? "Kasor: the deployed cc_buyback program could not be read, so the Bot cannot tell whether it is the one the pNFT and legacy Settles were tested against. No pNFT or legacy Loan is settled or forfeited until it can."
        : `Kasor: the deployed cc_buyback program (SHA-256 ${found}) is not the one the pNFT and legacy Settles were tested against (${watch.expectedHash}). Its policy layout may have changed. No pNFT or legacy Loan is settled or forfeited until the layout is re-checked, both Settles are re-run against it and CC_BUYBACK_PROGRAM_HASH is updated.`;
    try {
      await watch.notify({ event: "cc-buyback-changed", text });
    } catch (error) {
      logger.warn("alert-not-sent", { event: "cc-buyback-changed", error: describe(error) });
    }
  }

  /**
   * A Loan never drawn whose compressed Card is lost closes at once (ADR 0014), so the Card's new owner can deposit it.
   * Nothing was lent, so these are looked for every hour rather than tracked; a Card the Custody can still move, a frozen
   * one and one the DAS API cannot answer for are left alone.
   */
  private async closeLostUndrawn(): Promise<void> {
    const { chain, logger } = this.deps;
    this.nextLostSweepAt = this.deps.now() + LOST_SWEEP_SECS;
    if (!chain.lostCompressedCard) return;
    let loans: { address: Address; loan: Loan }[];
    try {
      loans = await chain.listUndrawnCompressedLoans();
    } catch (error) {
      logger.warn("lost-sweep-failed", { error: describe(error) });
      return;
    }
    for (const { address, loan } of loans) {
      const built = await (this.deps.buildExit ?? buildExit)(chain, {
        kind: "forfeit",
        lostCardOnly: true,
        card: loan.card,
        loanNumber: loan.loanNumber,
        by: this.deps.bot.address,
      });
      if (!built.ok) continue;
      const fields = { loan: address, card: loan.card };
      const sent = await this.signAndSend(built);
      if (sent.ok) logger.info("loan-lost-close-sent", { ...fields, signature: sent.signature });
      else logger.warn("lost-close-failed", { ...fields, error: sent.error });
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
        unreadable = true;
        logger.error("settle-state-failed", { loan: address, error: describe(error) });
      }
      this.tracked.set(address, {
        address,
        loan,
        ...(pending ? { pendingSettle: pending } : {}),
        ...(unreadable ? { stateUnreadable: true } : {}),
        loanNumber: loan.loanNumber,
        raised: new Map<AlertEvent, number>(),
        failures: 0,
        tracking: {
          alerted: false,
          nextAt: Number(loan.deadline) + settings.deadlineSlackSecs,
          attempts: 0,
          lastReason: "none",
        },
      });
      if (unreadable) {
        const entry = this.tracked.get(address) as Tracked;
        await this.raise(
          entry,
          alertOf(entry, entry.tracking, "settle-state-unreadable", settleStateUnreadableText(address)),
        );
      }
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
    } else if (exit?.kind === "lost") {
      this.deps.logger.info("loan-closed-as-lost", {
        ...fields,
        signature: exit.signature,
        caller: exit.caller,
        ownerNow: exit.ownerNow,
        principal: exit.principal,
        receiptSwept: exit.receiptSwept,
      });
    } else if (exit?.kind === "settled" && exit.caller === this.deps.bot.address) {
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

  private known(entry: Tracked, look: Pick<Known, "lookedAt" | "read">): Known {
    return {
      ...look,
      address: entry.address,
      loan: entry.loan,
      now: this.deps.now(),
      settings: this.deps.settings,
      tracking: entry.tracking,
      pendingSettle: entry.pendingSettle !== undefined,
      stateUnreadable: entry.stateUnreadable === true,
      pnftLookupTable: this.deps.pnftLookupTable,
      compressedLookupTable: this.deps.compressedLookupTable === true,
      ccBuyback: !this.deps.ccBuybackWatch
        ? "unwatched"
        : this.ccBuybackAsTested
          ? "as-tested"
          : "not-as-tested",
    };
  }

  /** One look at a Loan: ask `decide`, say what it says, do the one thing it names, and ask again with the answer. */
  private async process(entry: Tracked): Promise<void> {
    if (!(await this.stillOpen(entry))) return;
    const read: Read = {};
    const look = { lookedAt: this.deps.now(), read };
    let built: ExitResult | undefined;
    for (;;) {
      const { tell, tracking, next } = decide(this.known(entry, look));
      entry.tracking = tracking;
      for (const item of tell) await this.say(entry, item);
      switch (next.kind) {
        case "wait":
        case "hold":
        case "done":
          return;
        case "retry-job":
          throw next.cause;
        case "plan-next-look":
          read.nextLook = {
            reason: next.reason,
            noLaterThan: next.noLaterThan,
            messageDue: next.readMessageDue && (await this.messageStillDue(entry)),
            random: this.deps.random(),
          };
          break;
        case "check-pending-settle":
          read.pendingSettle = await this.pendingSettleStatus(entry);
          break;
        case "reread-settle-state":
          read.settleState = await this.rereadSettleState(entry);
          break;
        case "read-card": {
          const card = await readExitCard(this.deps.chain, entry.loan.card, next.standard);
          read.card = {
            config: await this.deps.chain.getConfig(),
            card,
            ...(next.standard === "compressed"
              ? { compressed: await this.compressedFacts(entry.loan.card, card) }
              : {}),
          };
          break;
        }
        case "request-quote":
          read.quote = await this.requestQuote(
            entry,
            read.card?.config ?? (await this.deps.chain.getConfig()),
          );
          break;
        case "build-settle":
          built = await this.build(entry, { kind: "settle", quote: next.quote });
          read.settleBuild = settleBuildOf(built);
          break;
        case "build-forfeit": {
          const startedAt = this.deps.now();
          built = await this.build(entry, { kind: "forfeit" });
          read.forfeitBuild = { ...forfeitBuildOf(built), startedAt };
          break;
        }
        case "build-lost-close": {
          const startedAt = this.deps.now();
          built = await this.build(entry, { kind: "forfeit", lostCardOnly: true });
          read.forfeitBuild = { ...forfeitBuildOf(built), startedAt, lostCardOnly: true };
          break;
        }
        case "send-settle": {
          const attempt = built && (await this.settle(entry, built));
          if (!attempt) return;
          read.settle = attempt;
          break;
        }
        case "send-forfeit": {
          const attempt = built && (await this.forfeit(entry, built));
          if (!attempt) return;
          read.forfeit = attempt;
          break;
        }
      }
    }
  }

  /** What `decide` judges a compressed Card by: whether its Custody can move it, and if not, what reading it as lost found. */
  private async compressedFacts(
    card: Address,
    read: ExitCard | null,
  ): Promise<NonNullable<NonNullable<Read["card"]>["compressed"]>> {
    const [custody] = await findKasorPda("custody", card);
    if (read?.standard === "compressed" && read.compressed.owner === custody && !read.compressed.locked)
      return { custodyMoves: true };
    const lost = await this.deps.chain.lostCompressedCard?.(card, custody);
    return { custodyMoves: false, lost: lost === "not-lost" ? "not-lost" : lost ? "lost" : "unread" };
  }

  private async say(entry: Tracked, item: Tell): Promise<void> {
    switch (item.kind) {
      case "log":
        return this.deps.logger[item.level](item.event, item.fields);
      case "alert":
        return this.raise(entry, item.alert, item.every);
      case "check-balance":
        return this.checkBalance(item.when);
      case "send-player-message":
        return this.notifyDue(entry, item.unresolved);
    }
  }

  private async pendingSettleStatus(entry: Tracked): Promise<Read["pendingSettle"]> {
    const pending = entry.pendingSettle;
    if (!pending) return undefined;
    let status: "confirmed" | "failed" | "unknown" = "unknown";
    try {
      status = await this.deps.chain.signatureStatus(pending.signature, pending.lastValidBlockHeight);
    } catch (error) {
      this.deps.logger.warn("signature-status-failed", { loan: entry.address, error: describe(error) });
    }
    if (status === "failed") {
      this.deps.logger.info("settle-not-landed", {
        loan: entry.address,
        card: entry.loan.card,
        signature: pending.signature,
      });
      await this.clearSettleState(entry);
    }
    return { signature: pending.signature, status };
  }

  /** Collector Crypt's answer, with what is wrong with its Quote when it gave one. */
  private async requestQuote(entry: Tracked, config: Config): Promise<NonNullable<Read["quote"]>> {
    const { chain, cc } = this.deps;
    const { card } = entry.loan;
    const askedAt = this.deps.now();
    const [custody] = await findKasorPda("custody", card);
    const outcome = await cc.requestQuote({ card, custody, sellerProgram: KASOR_PROGRAM_ADDRESS });
    if (outcome.kind === "unavailable") return { ...outcome, askedAt };
    let policyData: Uint8Array | null = null;
    try {
      const policy = await chain.getAccount(config.ccPolicy);
      policyData = policy && policy.owner === config.ccProgram ? policy.data : null;
    } catch {
      policyData = null;
    }
    try {
      const problem = await quoteProblem(outcome.quote, {
        ccProgram: config.ccProgram,
        usdcMint: config.usdcMint,
        custody,
        card,
        policyData,
        now: askedAt,
      });
      return { kind: "quote", quote: outcome.quote, problem, askedAt };
    } catch (cause) {
      return { kind: "unchecked", quote: outcome.quote, cause, askedAt };
    }
  }

  /** An Exit the Bot could not sign is a send that failed: nothing was broadcast and nothing is written down. */
  private async signAndSend(
    built: BuiltExit,
    beforeBroadcast?: (pending: { signature: string; lastValidBlockHeight: bigint }) => Promise<void>,
  ): Promise<SendResult> {
    let transaction: BuiltExit["transaction"];
    try {
      transaction = await signExit(built, [this.deps.bot]);
    } catch (error) {
      return { ok: false, error: describe(error), programError: programErrorName(error) };
    }
    return this.deps.chain.sendTransaction({
      transaction,
      lastValidBlockHeight: built.lastValidBlockHeight,
      beforeBroadcast,
    });
  }

  private async sendSettle(entry: Tracked, built: BuiltExit): Promise<SendResult> {
    const { settleState } = this.deps;
    try {
      return await this.signAndSend(built, async (pending) => {
        await settleState.put(entry.loan.card, entry.loanNumber, pending);
        entry.pendingSettle = pending;
      });
    } catch (error) {
      if (entry.pendingSettle) {
        return { ok: false as const, error: describe(error), uncertain: entry.pendingSettle };
      }
      throw error;
    }
  }

  /** A policy that could not be asked for is a policy that cannot be read, for a Settle and a Forfeit alike. */
  private async build(
    entry: Tracked,
    exit: { kind: "forfeit"; lostCardOnly?: true } | { kind: "settle"; quote: CollectorCryptSettleQuote },
  ): Promise<ExitResult> {
    const built = await (this.deps.buildExit ?? buildExit)(this.deps.chain, {
      ...exit,
      card: entry.loan.card,
      loanNumber: entry.loanNumber,
      by: this.deps.bot.address,
    });
    if (!built.ok && built.reason === "could-not-check" && built.reading === "policy")
      return { ...built, reason: "policy-unreadable", detail: "the policy account could not be read" };
    return built;
  }

  private async closed(entry: Tracked): Promise<void> {
    this.tracked.delete(entry.address);
    await this.forgetEmail(entry);
    await this.clearSettleState(entry);
  }

  /** Signs and sends the Settle that was built. Null when the Loan turned out to be closed already. */
  private async settle(entry: Tracked, built: ExitResult): Promise<SettleAttempt | null> {
    const result = built.ok ? await this.sendSettle(entry, built) : notSent(built);
    if (result.ok) {
      await this.closed(entry);
      return { kind: "sent", signature: result.signature };
    }
    if (result.uncertain) {
      entry.pendingSettle = result.uncertain;
      return { kind: "unconfirmed", signature: result.uncertain.signature, error: result.error };
    }
    await this.clearSettleState(entry);
    if (!(await this.stillOpen(entry))) return null;
    return { kind: "failed", error: result.error, programError: result.programError };
  }

  /** Signs and sends the Forfeit that was built. Null when the Loan turned out to be closed already. */
  private async forfeit(entry: Tracked, built: ExitResult): Promise<ForfeitAttempt | null> {
    const result = built.ok ? await this.signAndSend(built) : notSent(built);
    if (result.ok) {
      await this.closed(entry);
      return { kind: "sent", signature: result.signature };
    }
    if (!(await this.stillOpen(entry))) return null;
    return { kind: "failed", error: result.error, programError: result.programError };
  }

  private async clearSettleState(entry: Tracked): Promise<void> {
    entry.pendingSettle = undefined;
    try {
      await this.deps.settleState.delete(entry.loan.card, entry.loanNumber);
    } catch (error) {
      this.deps.logger.warn("settle-state-failed", { loan: entry.address, error: describe(error) });
    }
  }

  private async rereadSettleState(entry: Tracked): Promise<"readable" | "unreadable"> {
    try {
      const pending = await this.deps.settleState.get(entry.loan.card, entry.loanNumber);
      entry.stateUnreadable = false;
      entry.pendingSettle = pending ?? undefined;
      return "readable";
    } catch {
      return "unreadable";
    }
  }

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

  /** Sends the Player the one message, unless it went out, may have gone out, or no address was left. */
  private async notifyDue(entry: Tracked, unresolvedAlert: Alert): Promise<void> {
    const { emails, mailer, logger } = this.deps;
    const loan = entry.loan;
    if (!emails || !mailer) return;
    const now = Math.floor(this.deps.now());
    let record: Awaited<ReturnType<EmailStore["get"]>>;
    try {
      record = await emails.get(loan.card, entry.loanNumber);
    } catch (error) {
      logger.warn("email-store-failed", { loan: entry.address, error: describe(error) });
      return;
    }
    if (!record || record.notifiedAt !== undefined || record.loggedAt !== undefined) return;
    const unresolved = async () => this.raise(entry, unresolvedAlert);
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
      forfeitDate: new Date(forfeitAt(loan) * 1_000),
      card: `Card ${loan.card}`,
    });
    let delivered: boolean;
    try {
      ({ delivered } = await mailer.send({ to: record.email, ...message }));
    } catch (error) {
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

  private async forgetEmail(entry: Tracked): Promise<void> {
    try {
      await this.deps.emails?.deleteLoan(entry.loan.card, entry.loanNumber);
    } catch (error) {
      this.deps.logger.warn("email-store-failed", { loan: entry.address, error: describe(error) });
    }
  }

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
        const [loanAddress] = await findKasorPda("loan", record.card);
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

  /** Posts an alert once per Loan and event, or again once `every` seconds have passed. */
  private async raise(entry: Tracked, alert: Alert, every?: number): Promise<void> {
    const { event } = alert;
    const now = this.deps.now();
    const last = entry.raised.get(event);
    if (last !== undefined && (every === undefined || now - last < every)) return;
    entry.raised.set(event, now);
    this.deps.logger.error(event === "unsettled-at-window-end" ? event : "alert-raised", { ...alert });
    try {
      await this.deps.postAlert(alert);
    } catch (error) {
      this.deps.logger.error("alert-delivery-failed", { loan: entry.address, error: describe(error) });
    }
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

/** A refusal to build, as the answer of a send that never happened, so it takes the path of a failed send. */
function notSent(refusal: ExitRefusal): Extract<SendResult, { ok: false; uncertain?: undefined }> {
  if (refusal.reason === "does-not-fit")
    return {
      ok: false,
      error: `the transaction is ${refusal.size} bytes, over the ${PACKET_LIMIT} byte limit, and was not sent`,
      programError: TRANSACTION_TOO_LARGE,
    };
  if (refusal.reason === "could-not-check")
    return { ok: false, error: refusal.detail, programError: programErrorName(refusal.cause) };
  return { ok: false, error: refusal.detail };
}

function guessOf(built: ExitResult): { guess?: RuleSetGuess } {
  if (!built.ok) return built.guessingRuleSet ? { guess: {} } : {};
  const { ruleSet } = built.notes;
  if (ruleSet.kind !== "guessed") return {};
  const { failedElsewhere } = ruleSet;
  return {
    guess: {
      found: {
        ruleSet: ruleSet.ruleSet,
        ...(failedElsewhere
          ? {
              failedElsewhere: { error: failedElsewhere.error, failedProgram: failedElsewhere.failedProgram },
            }
          : {}),
      },
    },
  };
}

/** The refusals that end any Exit before a send: a Card that cannot be moved, and a network that could not be asked. */
function unbuiltOf(
  refusal: ExitRefusal,
): { kind: "cannot-be-moved"; failures: string[] } | { kind: "could-not-ask"; cause: unknown } | null {
  if (refusal.reason === "cannot-be-moved") {
    return {
      kind: "cannot-be-moved",
      failures: refusal.failures.map(
        ({ ruleSet, failure }) => `${ruleSet ?? "no rule set"}: ${failure.programError ?? failure.error}`,
      ),
    };
  }
  if (refusal.reason === "could-not-check" && refusal.reading !== "blockhash")
    return { kind: "could-not-ask", cause: refusal.cause };
  return null;
}

/** What the decision hears of a built Settle. A refusal it has no name for is `ready`: the send reports it as failed. */
function settleBuildOf(built: ExitResult): SettleBuild {
  const guess = guessOf(built);
  if (built.ok) return { ...guess, kind: "ready" };
  const unbuilt = unbuiltOf(built);
  if (unbuilt) return { ...guess, ...unbuilt };
  if (built.reason === "policy-unreadable")
    return { ...guess, kind: "policy-unreadable", detail: built.detail };
  if (built.reason === "memo-too-long") return { ...guess, kind: "memo-too-long" };
  return { ...guess, kind: "ready" };
}

function forfeitBuildOf(built: ExitResult): ForfeitBuild {
  const guess = guessOf(built);
  if (built.ok) return { ...guess, kind: "ready" };
  const unbuilt = unbuiltOf(built);
  if (unbuilt) return { ...guess, ...unbuilt };
  if (built.reason === "treasury-not-set") return { ...guess, kind: "treasury-not-set" };
  if (built.reason === "card-not-lost") return { ...guess, kind: "card-not-lost" };
  return { ...guess, kind: "ready" };
}

function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
