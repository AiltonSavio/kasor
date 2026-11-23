import {
  CARD_MARGIN_PROGRAM_ADDRESS,
  type CollectorCryptSettleQuote,
  findCardMarginPda,
  getSettleInstructions,
  type Loan,
  LoanState,
} from "@card-margin/sdk";
import type { Address, TransactionSigner } from "@solana/kit";
import type { CollectorCrypt, QuoteFailure } from "./cc";
import type { BotChain } from "./chain";
import { CORE_PROGRAM, parseCoreAsset } from "./core";
import type { Logger } from "./log";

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
   * After the Buyback Window ends a Settle can still succeed until a buyer's Default Sale lands, so the Bot goes on asking
   * at this interval (a few times a day) instead of at the retry backoff.
   */
  graceRetrySecs: number;
}

/** Sent to the webhook, and logged, for a Loan the Bot could not settle before the end of its Buyback Window. */
export interface Alert {
  event: "unsettled-at-window-end";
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
}

interface Tracked {
  address: Address;
  loan: Loan;
  /** The Loan number found at discovery; every step of this job is for this number only. */
  loanNumber: bigint;
  /** The window-end alert has been raised for this job. */
  alerted: boolean;
  /** When to look at this Loan next; `Infinity` once nothing more can be done for it. */
  nextAt: number;
  attempts: number;
  lastReason: string;
}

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
  }

  /** The Loan is gone: say how it ended, from the chain's history when that can be read. A Default Sale is a finished job. */
  private async closedByOther(entry: Tracked, how: string) {
    this.tracked.delete(entry.address);
    const fields = { loan: entry.address, card: entry.loan.card, loanNumber: entry.loanNumber };
    let exit: Awaited<ReturnType<BotChain["exitOf"]>> = null;
    try {
      exit = await this.deps.chain.exitOf(entry.address, entry.loanNumber);
    } catch (error) {
      this.deps.logger.warn("exit-lookup-failed", { ...fields, error: describe(error) });
    }
    if (exit?.kind === "default-sold") {
      this.deps.logger.info("loan-default-sold", {
        ...fields,
        signature: exit.signature,
        buyer: exit.buyer,
        price: exit.price,
        toPool: exit.toPool,
        toPlayer: exit.toPlayer,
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

  private retryLater(entry: Tracked, reason: string) {
    const { settings } = this.deps;
    entry.attempts += 1;
    entry.lastReason = reason;
    const wait = Math.min(settings.retryMaxSecs, settings.retryBaseSecs * 2 ** (entry.attempts - 1));
    const jitter = 0.8 + 0.4 * this.deps.random();
    const now = this.deps.now();
    const windowEnd = Number(entry.loan.windowEnd);
    // The Grace Period: the window has ended but a Settle can still land until a buyer's Default Sale does.
    if (now >= windowEnd) {
      entry.nextAt = now + settings.graceRetrySecs;
      return;
    }
    // Before the window ends the last look is at its end, to raise the alert there.
    entry.nextAt = Math.min(now + wait * jitter, windowEnd);
  }

  private async process(entry: Tracked): Promise<void> {
    const { chain, cc, logger } = this.deps;
    if (!(await this.stillOpen(entry))) return;
    const loan = entry.loan;
    const now = this.deps.now();
    const deadline = Number(loan.deadline);
    const windowEnd = Number(loan.windowEnd);

    if (now >= windowEnd && !entry.alerted) await this.alert(entry);
    if (now < deadline + this.deps.settings.deadlineSlackSecs) {
      entry.nextAt = deadline + this.deps.settings.deadlineSlackSecs;
      return;
    }

    const [config, cardAccount] = await Promise.all([chain.getConfig(), chain.getAccount(loan.card)]);
    const asset = cardAccount?.owner === CORE_PROGRAM ? parseCoreAsset(cardAccount.data) : null;
    const [custody] = await findCardMarginPda("custody", loan.card);
    const fields = { loan: entry.address, card: loan.card, attempt: entry.attempts + 1 };
    if (!asset) {
      logger.warn("card-unreadable", fields);
      return this.retryLater(entry, "card-unreadable");
    }

    const outcome = await cc.requestQuote({
      card: loan.card,
      custody,
      sellerProgram: CARD_MARGIN_PROGRAM_ADDRESS,
    });
    if (outcome.kind === "unavailable") {
      const detail = { ...fields, cause: outcome.cause, status: outcome.status, detail: outcome.detail };
      if (NEEDS_A_PERSON.has(outcome.cause)) logger.error("quote-unavailable", detail);
      else logger.warn("quote-unavailable", detail);
      return this.retryLater(entry, outcome.cause);
    }
    const quote: CollectorCryptSettleQuote = outcome.quote;
    const price = BigInt(quote.price);
    const recovering = now >= Number(loan.recoveryAt);
    if (price < loan.floor) {
      // From the recovery time anyone may settle at any price that covers the debt; before it only at the Floor or more.
      if (!recovering) {
        logger.warn("price-below-floor", { ...fields, price: quote.price, floor: loan.floor, recovering });
        this.retryLater(entry, "price-below-floor");
        entry.nextAt = Math.min(entry.nextAt, Number(loan.recoveryAt));
        return;
      }
      if (price < loan.principal + loan.fee) {
        logger.warn("price-below-debt", { ...fields, price: quote.price, debt: loan.principal + loan.fee });
        return this.retryLater(entry, "price-below-debt");
      }
    }

    const instructions = await getSettleInstructions({
      caller: this.deps.bot,
      player: loan.player,
      card: loan.card,
      collection: asset.collection,
      ccPolicy: config.ccPolicy,
      usdcMint: config.usdcMint,
      expectedLoanNumber: entry.loanNumber,
      quote,
    });
    const result = await chain.send({ feePayer: this.deps.bot, instructions });
    if (result.ok) {
      this.tracked.delete(entry.address);
      logger.info("loan-settled", {
        ...fields,
        signature: result.signature,
        price: quote.price,
        floor: loan.floor,
        recovering: price < loan.floor,
      });
      return;
    }
    if (!(await this.stillOpen(entry))) return;
    logger.warn("settle-failed", { ...fields, error: result.error, programError: result.programError });
    await this.checkBalance("after-failed-send");
    this.retryLater(entry, `settle-failed${result.programError ? `:${result.programError}` : ""}`);
  }

  private async alert(entry: Tracked): Promise<void> {
    entry.alerted = true;
    const { loan } = entry;
    const alert: Alert = {
      event: "unsettled-at-window-end",
      text: `Card Margin: Loan ${entry.address} (Card ${loan.card}) was not settled before the end of its Buyback Window. Last reason: ${entry.lastReason}.`,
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
    };
    this.deps.logger.error("unsettled-at-window-end", { ...alert });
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

function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
