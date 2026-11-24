import {
  CARD_MARGIN_PROGRAM_ADDRESS,
  type CollectorCryptSettleQuote,
  findCardMarginPda,
  forfeitStart,
  getForfeitLoanInstruction,
  getSettleInstructions,
  type Loan,
  LoanState,
} from "@card-margin/sdk";
import type { Address, Instruction, TransactionSigner } from "@solana/kit";
import { getSetComputeUnitLimitInstruction } from "@solana-program/compute-budget";
import type { CollectorCrypt, QuoteFailure } from "./cc";
import type { BotChain } from "./chain";
import { CORE_PROGRAM, parseCoreAsset } from "./core";
import { dueSettleMessage, type EmailStore, type Mailer } from "./email";
import type { Logger } from "./log";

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
  | "forfeit-held-covering-quote";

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
}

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
        await this.checkBalance("start");
      }
      if (this.deps.now() >= this.nextDiscoveryAt) await this.discover();
      for (const entry of [...this.tracked.values()]) {
        if (entry.nextAt <= this.deps.now()) await this.process(entry);
      }
    } catch (error) {
      logger.error("tick-failed", { error: describe(error) });
    }
    let wake = this.nextDiscoveryAt;
    for (const entry of this.tracked.values()) wake = Math.min(wake, entry.nextAt);
    return Number.isFinite(wake) ? wake : this.deps.now() + settings.discoveryIntervalSecs;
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

  private async discover(): Promise<void> {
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
      this.tracked.set(address, {
        address,
        loan,
        loanNumber: loan.loanNumber,
        alerted: false,
        raised: new Map<AlertEvent, number>(),
        nextAt: Number(loan.deadline) + settings.deadlineSlackSecs,
        attempts: 0,
        lastReason: "none",
      });
      logger.info("loan-discovered", {
        loan: address,
        card: loan.card,
        loanNumber: loan.loanNumber,
        deadline: Number(loan.deadline),
        windowEnd: Number(loan.windowEnd),
        secondsToDeadline: Number(loan.deadline) - now,
      });
    }
    for (const [address, entry] of this.tracked) {
      if (!seen.has(address)) await this.closedByOther(entry, "no longer among the program's open Loans");
    }
    await this.pruneEmails();
  }

  /** The Loan is gone: say how it ended, from the chain's history when that can be read. Whoever closed it, the job is finished. */
  private async closedByOther(entry: Tracked, how: string) {
    this.tracked.delete(entry.address);
    await this.forgetEmail(entry);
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
    if (after !== undefined && now < sendAt + after) entry.nextAt = Math.min(entry.nextAt, sendAt + after);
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
      entry.pendingSettle = undefined;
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

    const [config, cardAccount] = await Promise.all([chain.getConfig(), chain.getAccount(loan.card)]);
    const asset = cardAccount?.owner === CORE_PROGRAM ? parseCoreAsset(cardAccount.data) : null;
    const fields = { loan: entry.address, card: loan.card, attempt: entry.attempts + 1 };
    let outcome: SettleOutcome;
    if (!asset) {
      logger.warn("card-unreadable", fields);
      outcome = { kind: "failed", reason: "card-unreadable" };
    } else {
      outcome = await this.trySettle(entry, config, asset.collection, fields);
    }
    if (outcome.kind === "settled") return;

    // Not settled at or after the Deadline: the Player hears of it once, and a forfeit is considered.
    await this.notifyDue(entry);
    if (outcome.kind === "stopped") return;
    entry.lastReason = outcome.reason;
    if (now >= this.forfeitSendAt(loan) && asset) {
      if (outcome.kind === "no-covering-quote") return this.forfeit(entry, config, asset.collection);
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
          now >= this.forfeitSendAt(loan) + after;
        if (forced) return this.forfeit(entry, config, asset.collection);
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
  }

  /** One attempt to settle: ask for a Quote for the Custody and send the Settle when it covers what the rules require. */
  private async trySettle(
    entry: Tracked,
    config: Awaited<ReturnType<BotChain["getConfig"]>>,
    collection: Address,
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
    const price = BigInt(quote.price);
    const debt = loan.principal + loan.fee;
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

    const instructions = await getSettleInstructions({
      caller: this.deps.bot,
      player: loan.player,
      card: loan.card,
      collection,
      ccPolicy: config.ccPolicy,
      usdcMint: config.usdcMint,
      expectedLoanNumber: entry.loanNumber,
      quote,
    });
    const result = await chain.send({ feePayer: this.deps.bot, instructions });
    if (result.ok) {
      this.tracked.delete(entry.address);
      await this.forgetEmail(entry);
      logger.info("loan-settled", {
        ...fields,
        signature: result.signature,
        price: quote.price,
        floor: loan.floor,
        recovering: price < loan.floor,
      });
      return { kind: "settled" };
    }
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
    await this.checkBalance("after-failed-send");
    const reason = `settle-failed${result.programError ? `:${result.programError}` : ""}`;
    await this.raise(
      entry,
      "settle-failed",
      `Card Margin: the Settle of Loan ${entry.address} failed with a covering Quote (${reason}). It is not forfeited for that; it needs a look.`,
    );
    return { kind: "failed", reason };
  }

  /** Sends `forfeit` for a Loan nothing could settle. Anyone may; the Card goes to the Config's Treasury, never to the Bot. */
  private async forfeit(
    entry: Tracked,
    config: Awaited<ReturnType<BotChain["getConfig"]>>,
    collection: Address,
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
      await this.raise(
        entry,
        "forfeit-failed",
        `Card Margin: forfeiting Loan ${entry.address} (Card ${loan.card}) failed: ${programError ?? error}. Nothing changed; it is tried again later.`,
      );
      entry.nextAt = retryAt;
    };
    if (config.treasury === UNSET_TREASURY) return fail("the Config names no Treasury", "TreasuryNotSet");
    const instructions: Instruction[] = [
      getSetComputeUnitLimitInstruction({ units: FORFEIT_COMPUTE_UNIT_LIMIT }),
      await getForfeitLoanInstruction({
        caller: this.deps.bot,
        player: loan.player,
        card: loan.card,
        collection,
        treasury: config.treasury,
        usdcMint: config.usdcMint,
        expectedLoanNumber: entry.loanNumber,
      }),
    ];
    const result = await chain.send({ feePayer: this.deps.bot, instructions });
    if (result.ok) {
      this.tracked.delete(entry.address);
      await this.forgetEmail(entry);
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

  /** The one message to the address left at the Draw, when a Settle that was due has not confirmed. */
  private async notifyDue(entry: Tracked): Promise<void> {
    const { emails, mailer, logger } = this.deps;
    const loan = entry.loan;
    if (!emails || !mailer || loan.version !== 3) return;
    let record: Awaited<ReturnType<EmailStore["get"]>>;
    try {
      record = await emails.get(loan.card, entry.loanNumber);
    } catch (error) {
      logger.warn("email-store-failed", { loan: entry.address, error: describe(error) });
      return;
    }
    if (!record || record.notifiedAt !== undefined) return;
    const owed = loan.principal + loan.fee;
    const usdc = `${owed / 1_000_000n}.${((owed % 1_000_000n) / 10_000n).toString().padStart(2, "0")}`;
    const message = dueSettleMessage({
      owedUsdc: usdc,
      forfeitDate: new Date(this.forfeitAt(loan) * 1_000),
      card: `Card ${loan.card}`,
    });
    try {
      await mailer.send({ to: record.email, ...message });
      await emails.markNotified(loan.card, entry.loanNumber, Math.floor(this.deps.now()));
      logger.info("email-sent", { loan: entry.address, card: loan.card, loanNumber: entry.loanNumber });
    } catch (error) {
      // The error's text may carry the address; only its kind is logged.
      logger.warn("email-failed", {
        loan: entry.address,
        card: loan.card,
        error: error instanceof Error ? error.name : "unknown",
      });
    }
  }

  /** The address is kept for one Loan only: gone when the Loan closes, however it closes. */
  private async forgetEmail(entry: Tracked): Promise<void> {
    try {
      await this.deps.emails?.delete(entry.loan.card, entry.loanNumber);
    } catch (error) {
      this.deps.logger.warn("email-store-failed", { loan: entry.address, error: describe(error) });
    }
  }

  /** Removes the address of any Loan that is gone, and keeps one whose Loan is still open (a Deposit not drawn yet). */
  private async pruneEmails(): Promise<void> {
    const { emails, chain } = this.deps;
    if (!emails) return;
    try {
      for (const record of await emails.list()) {
        const tracked = [...this.tracked.values()].some(
          (t) => t.loan.card === record.card && t.loanNumber === record.loanNumber,
        );
        if (tracked) continue;
        const [loanAddress] = await findCardMarginPda("loan", record.card);
        const loan = await chain.getLoan(loanAddress);
        if (!loan || loan.loanNumber !== record.loanNumber)
          await emails.delete(record.card, record.loanNumber);
      }
    } catch (error) {
      this.deps.logger.warn("email-prune-failed", { error: describe(error) });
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
