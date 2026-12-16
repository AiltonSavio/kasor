import {
  type CardStandard,
  type CollectorCryptSettleQuote,
  type Config,
  cardStandardOf,
  type ExitCard,
  forfeitStart,
  type Loan,
  LoanState,
  quoteStandardName,
  SHARED_PACKET_MEMO_MAX_LEN,
  settleRule,
} from "@kasor/sdk";
import type { Address } from "@solana/kit";
import type { QuoteFailure } from "./cc";
import { TRANSACTION_TOO_LARGE } from "./chain";
import type { Fields } from "./log";

export const NOTICE_AFTER_DEADLINE_SECS = 900;
const SIGNING_PROBLEMS = new Set([
  "policy-unreadable",
  "not-signed-by-the-policy-signer",
  "signature-invalid",
  "not-for-this-custody",
]);
const NEEDS_A_PERSON = new Set<string>(["card-invalid", "not-owner", "signer-mismatch", "rejected"]);
const LEGACY_CARD_FROZEN = "LegacyCardFrozen";
const LEGACY_CARD_FROZEN_REASON = "legacy-card-frozen";

export interface BotSettings {
  discoveryIntervalSecs: number;
  retryBaseSecs: number;
  retryMaxSecs: number;
  minBotLamports: bigint;
  deadlineSlackSecs: number;
  graceRetrySecs: number;
  forfeitSlackSecs: number;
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
  | "compressed-not-configured"
  | "compressed-card-lost"
  | "compressed-card-frozen"
  | "legacy-card-frozen"
  | "transaction-too-large"
  | "card-unreadable"
  | "cc-buyback-changed"
  | "rule-set-unreadable"
  | "card-cannot-be-moved";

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

/** What the Bot remembers about a Loan between looks, and the decision alone changes. */
export interface LoanTracking {
  /** The alert at the end of the Buyback Window was raised. */
  alerted: boolean;
  /** Since when Collector Crypt has given no clear answer, without a break. */
  unknownSince?: number;
  nextAt: number;
  attempts: number;
  lastReason: string;
}

export type QuoteRead =
  | { kind: "unavailable"; cause: QuoteFailure; status: number; detail: string }
  /** Checking the Quote threw. */
  | { kind: "unchecked"; quote: CollectorCryptSettleQuote; cause: unknown }
  | { kind: "quote"; quote: CollectorCryptSettleQuote; problem: string | null };

/** A rule set that had to be guessed, with the one found once the Exit was built. */
export interface RuleSetGuess {
  found?: { ruleSet: Address | null; failedElsewhere?: { error: string; failedProgram?: Address } };
}

type Sent = { kind: "sent"; signature: string };
/** A send that failed with the Loan still open, or an Exit never sent for its size or for want of a blockhash. */
type Failed = { kind: "failed"; error: string; programError?: string };
type CannotBeMoved = { kind: "cannot-be-moved"; failures: string[] };
/** The network gave no answer while the Exit was built. */
type CouldNotAsk = { kind: "could-not-ask"; cause: unknown };

/**
 * How building one Exit ended. `ready`: it is built, or it was refused for its size or for want of a blockhash, which
 * the send then reports as a send that failed.
 */
export type SettleBuild = { guess?: RuleSetGuess } & (
  | { kind: "ready" }
  | { kind: "policy-unreadable"; detail: string }
  | { kind: "memo-too-long" }
  | CannotBeMoved
  | CouldNotAsk
);
export type ForfeitBuild = { guess?: RuleSetGuess } & (
  | { kind: "ready" }
  | { kind: "treasury-not-set" }
  /** The close of a Lost compressed Card was asked for and the Card read now is not lost: it is back in its Custody. */
  | { kind: "card-not-lost" }
  /** A compressed Card's Forfeit found the Card neither its Custody's nor readable as lost: the DAS API had no answer. */
  | { kind: "card-unreadable" }
  | CannotBeMoved
  | CouldNotAsk
);

/** How sending one Exit ended. */
export type SettleAttempt = Sent | Failed | { kind: "unconfirmed"; signature: string; error: string };
export type ForfeitAttempt = Sent | Failed;

/** What has been read about the Loan in this look, in the order it is asked for. */
export interface Read {
  pendingSettle?: { signature: string; status: "confirmed" | "failed" | "unknown" };
  settleState?: "readable" | "unreadable";
  /**
   * `compressed`, for a compressed Card: whether its Custody can move it now; when it cannot, what reading it as lost found:
   * `lost` (burned, someone else's, non-transferable), `not-lost` (the Custody owns it, frozen), or `unread` (no answer).
   */
  card?: {
    config: Config;
    card: ExitCard | null;
    compressed?: { custodyMoves: boolean; lost?: "lost" | "not-lost" | "unread" };
  };
  /** `askedAt`: the clock just before Collector Crypt was asked, against which the Quote and the Settle rule are judged. */
  quote?: QuoteRead & { askedAt: number };
  settleBuild?: SettleBuild;
  settle?: SettleAttempt;
  /**
   * `startedAt`: the clock just before the Forfeit was built, from which its retry is counted. `lostCardOnly`: it was
   * built as the close of a Lost compressed Card only (`build-lost-close`).
   */
  forfeitBuild?: ForfeitBuild & { startedAt: number; lostCardOnly?: true };
  forfeit?: ForfeitAttempt;
  /** Asked for last, once everything has been said: what the next look's time still needs. */
  nextLook?: NextLook & { messageDue: boolean; random: number };
}

/** `reason` is why the Loan is looked at again; `noLaterThan` a time the backoff may not pass. */
export interface NextLook {
  reason: string;
  noLaterThan?: number;
}

export interface Known {
  address: Address;
  loan: Loan;
  /** When this look at the Loan began: every judgement of time is made against it, however long an answer took. */
  lookedAt: number;
  /** The time now, from which a wait is counted. */
  now: number;
  settings: BotSettings;
  tracking: LoanTracking;
  /** A Settle of this Loan was written down as sent and is not known to have failed. */
  pendingSettle: boolean;
  /** The record of sent Settles cannot be read. */
  stateUnreadable: boolean;
  pnftLookupTable: boolean;
  compressedLookupTable: boolean;
  ccBuyback: "unwatched" | "as-tested" | "not-as-tested";
  read: Read;
}

export type Tell =
  | { kind: "log"; level: "info" | "warn" | "error"; event: string; fields: Fields }
  | { kind: "alert"; alert: Alert; every?: number }
  | { kind: "check-balance"; when: string }
  /** Send the Player the one message if it is due; `unresolved` is raised when it may already have gone out. */
  | { kind: "send-player-message"; unresolved: Alert };

/** `hold` is a wait that needs a person: nothing more is sent for the Loan until they act. */
export type Next =
  | { kind: "check-pending-settle" }
  | { kind: "reread-settle-state" }
  | { kind: "read-card"; standard: CardStandard }
  | { kind: "request-quote" }
  | { kind: "build-settle"; quote: CollectorCryptSettleQuote }
  | { kind: "send-settle" }
  | { kind: "build-forfeit" }
  /**
   * The close of a Lost compressed Card only, never an ordinary Forfeit: it is chosen without a covering-Quote check, so
   * a Card back in the Custody when it is built is `card-not-lost`.
   */
  | { kind: "build-lost-close" }
  | { kind: "send-forfeit" }
  /**
   * Answered with `nextLook`: whether the Player's one message is still due (read only when `readMessageDue`) and a
   * number between 0 and 1 for the backoff's jitter.
   */
  | ({ kind: "plan-next-look"; readMessageDue: boolean } & NextLook)
  | { kind: "wait"; until: number }
  | { kind: "hold"; until: number }
  | { kind: "done" }
  | { kind: "retry-job"; cause: unknown };

export interface Decision {
  /** What to say, in order, before doing `next`. */
  tell: Tell[];
  tracking: LoanTracking;
  next: Next;
}

type SettleOutcome =
  | { kind: "no-covering-quote"; reason: string }
  | { kind: "unknown-quote"; reason: string }
  | { kind: "failed"; reason: string }
  | { kind: "waiting"; reason: string; until: number }
  | { kind: "stopped"; needsAPerson: boolean };

export function forfeitAt(loan: Loan): number {
  return loan.version === 3 ? Number(forfeitStart(loan.windowEnd, loan.drawnAt)) : Number.POSITIVE_INFINITY;
}

export function alertOf(
  known: Pick<Known, "address" | "loan">,
  tracking: LoanTracking,
  event: AlertEvent,
  text: string,
  signature?: string,
): Alert {
  const { loan } = known;
  return {
    event,
    text,
    loan: known.address,
    card: loan.card,
    player: loan.player,
    principal: loan.principal.toString(),
    fee: loan.fee.toString(),
    floor: loan.floor.toString(),
    deadline: Number(loan.deadline),
    windowEnd: Number(loan.windowEnd),
    attempts: tracking.attempts,
    lastReason: tracking.lastReason,
    ...(signature ? { signature } : {}),
  };
}

export const settleStateUnreadableText = (loan: Address) =>
  `Kasor: the file that says whether a Settle of Loan ${loan} is pending cannot be read. The Loan is not forfeited until a person repairs or removes it.`;

/**
 * The one next thing to do for a drawn Loan, from everything read about it so far, with what to say first and the
 * Loan's next tracked state. It is asked again after each thing it names is done and its answer added to `read`; it
 * speaks only about the newest answer.
 */
export function decide(known: Known): Decision {
  const { address, loan, lookedAt, now, settings, read } = known;
  const tracking = { ...known.tracking };
  const tell: Tell[] = [];
  const deadline = Number(loan.deadline);
  const fields = { loan: address, card: loan.card, attempt: tracking.attempts + 1 };
  const noticeAt = deadline + NOTICE_AFTER_DEADLINE_SECS;
  const hour = Math.min(settings.graceRetrySecs, 3_600);
  const askedAt = read.quote?.askedAt ?? lookedAt;
  const forfeitRetryAt = (read.forfeitBuild?.startedAt ?? now) + hour;

  const log = (level: "info" | "warn" | "error", event: string, logged: Fields) =>
    tell.push({ kind: "log", level, event, fields: logged });
  const alert = (event: AlertEvent, text: string, options: { signature?: string; every?: number } = {}) =>
    tell.push({
      kind: "alert",
      alert: alertOf(known, tracking, event, text, options.signature),
      ...(options.every === undefined ? {} : { every: options.every }),
    });
  const go = (next: Next): Decision => ({ tell, tracking, next });
  const wait = (until: number) => {
    tracking.nextAt = until;
    return go({ kind: "wait", until });
  };
  const hold = (until: number) => {
    tracking.nextAt = until;
    return go({ kind: "hold", until });
  };
  const cannotAct = (event: AlertEvent, text: string) => {
    tracking.lastReason = event;
    alert(event, text);
    return hold(now + hour);
  };
  const frozen = () => {
    tracking.lastReason = LEGACY_CARD_FROZEN_REASON;
    alert(
      "legacy-card-frozen",
      `Kasor: the Card's token account is frozen in Custody (Loan ${address}): Token Metadata may have changed; a person must look. Nothing more is sent for it, not even a forfeiture, until then.`,
    );
  };

  const retryLater = (reason: string, random: number) => {
    tracking.attempts += 1;
    tracking.lastReason = reason;
    const backoff = Math.min(settings.retryMaxSecs, settings.retryBaseSecs * 2 ** (tracking.attempts - 1));
    const jitter = 0.8 + 0.4 * random;
    const windowEnd = Number(loan.windowEnd);
    let nextAt =
      now >= windowEnd ? now + settings.graceRetrySecs : Math.min(now + backoff * jitter, windowEnd);
    const sendAt = forfeitAt(loan) + settings.forfeitSlackSecs;
    if (now < sendAt) nextAt = Math.min(nextAt, sendAt);
    const after = settings.forfeitWhenUnknownAfterSecs;
    if (after !== undefined && tracking.unknownSince !== undefined && now < tracking.unknownSince + after) {
      nextAt = Math.min(nextAt, tracking.unknownSince + after);
    }
    return nextAt;
  };

  /** After a Settle that did not close the Loan: the Player's message, then a Forfeit, a hold or a later look. */
  const conclude = (outcome: SettleOutcome): Decision => {
    if (loan.version === 3 && Math.floor(now) >= noticeAt) {
      tell.push({
        kind: "send-player-message",
        unresolved: alertOf(
          known,
          tracking,
          "email-send-unresolved",
          `Kasor: the one message for Loan ${address} may or may not have been sent; it is not sent again.`,
        ),
      });
    }
    if (outcome.kind === "stopped") {
      return go({ kind: outcome.needsAPerson ? "hold" : "wait", until: tracking.nextAt });
    }
    tracking.lastReason = outcome.reason;
    if (outcome.kind === "unknown-quote") tracking.unknownSince ??= lookedAt;
    else tracking.unknownSince = undefined;
    if (lookedAt >= forfeitAt(loan) + settings.forfeitSlackSecs && read.card?.card) {
      if (known.stateUnreadable) {
        log("warn", "forfeit-held-settle-state", fields);
        return go({ kind: "plan-next-look", readMessageDue: false, reason: "settle-state-unreadable" });
      }
      if (outcome.kind === "no-covering-quote") return go({ kind: "build-forfeit" });
      if (outcome.kind === "failed") {
        alert(
          "forfeit-held-covering-quote",
          `Kasor: the forfeiture time of Loan ${address} has passed, and a covering Quote exists whose Settle keeps failing (${outcome.reason}). It is not forfeited; a person should look.`,
        );
      }
      if (outcome.kind === "unknown-quote") {
        const after = settings.forfeitWhenUnknownAfterSecs;
        const forced =
          after !== undefined &&
          !NEEDS_A_PERSON.has(outcome.reason) &&
          !outcome.reason.startsWith("quote-invalid") &&
          tracking.unknownSince !== undefined &&
          lookedAt - tracking.unknownSince >= after;
        if (forced) return go({ kind: "build-forfeit" });
        log("warn", "forfeit-held-unknown-quote", { ...fields, cause: outcome.reason });
        alert(
          "forfeit-held-unknown-quote",
          `Kasor: the forfeiture time of Loan ${address} has passed and Collector Crypt gave no clear answer about buying the Card back (${outcome.reason}). It is not forfeited: that needs a clear refusal, or the operator's switch.`,
          { every: 86_400 },
        );
      }
    }
    return go({
      kind: "plan-next-look",
      readMessageDue: loan.version === 3 && lookedAt < noticeAt,
      reason: outcome.reason,
      ...(outcome.kind === "waiting" ? { noLaterThan: outcome.until } : {}),
    });
  };

  const afterNextLook = (plan: NonNullable<Read["nextLook"]>): Decision => {
    let nextAt = retryLater(plan.reason, plan.random);
    if (plan.noLaterThan !== undefined) nextAt = Math.min(nextAt, plan.noLaterThan);
    if (plan.messageDue) nextAt = Math.min(nextAt, noticeAt);
    return wait(nextAt);
  };

  const loanAndCard = { loan: address, card: loan.card };
  const guessNotes = (build: SettleBuild | ForfeitBuild) => {
    if (build.guess) {
      alert(
        "rule-set-unreadable",
        `Kasor: the Metadata of Card ${loan.card} (Loan ${address}) has a shape this Bot cannot read, so it does not know which rule set the Card names. It tries the Foundation rule set and then none, and sends only what simulates cleanly.`,
      );
    }
    const found = build.guess?.found;
    if (found?.failedElsewhere) {
      log("warn", "simulation-failed-elsewhere", {
        ...loanAndCard,
        error: found.failedElsewhere.error,
        failedProgram: found.failedElsewhere.failedProgram,
      });
    } else if (found) {
      log("info", "rule-set-found-by-simulation", { ...loanAndCard, ruleSet: found.ruleSet });
    }
  };
  const cannotBeMoved = (failures: string[]) => {
    log("error", "card-cannot-be-moved", { ...loanAndCard, failures });
    tracking.lastReason = "card-cannot-be-moved";
    alert(
      "card-cannot-be-moved",
      `Kasor: Card ${loan.card} (Loan ${address}) cannot be moved: neither the Foundation rule set nor none simulates cleanly (${failures.join("; ")}). Nothing is sent for it; it needs a look.`,
    );
  };

  const forfeit = { loan: address, card: loan.card, loanNumber: loan.loanNumber };
  const forfeitFailed = (error: string, programError?: string) => {
    if (programError === "ForfeitNotOpen") {
      log("info", "forfeit-not-open-yet", forfeit);
      return wait((read.forfeitBuild?.startedAt ?? now) + 60);
    }
    log("error", "forfeit-failed", { ...forfeit, error, programError });
    if (programError === LEGACY_CARD_FROZEN) {
      frozen();
      return hold(forfeitRetryAt);
    }
    const tooLarge = programError === TRANSACTION_TOO_LARGE;
    alert(
      tooLarge ? "transaction-too-large" : "forfeit-failed",
      tooLarge
        ? `Kasor: the forfeiture of Loan ${address} (Card ${loan.card}) does not fit in one transaction (${error}) and was not sent. It is tried again later.`
        : `Kasor: forfeiting Loan ${address} (Card ${loan.card}) failed: ${programError ?? error}. Nothing changed; it is tried again later.`,
    );
    return wait(forfeitRetryAt);
  };

  const afterForfeitBuild = (build: ForfeitBuild): Decision => {
    guessNotes(build);
    switch (build.kind) {
      case "cannot-be-moved":
        cannotBeMoved(build.failures);
        return hold(forfeitRetryAt);
      case "could-not-ask":
        return go({ kind: "retry-job", cause: build.cause });
      case "treasury-not-set":
        return forfeitFailed("the Config names no Treasury", "TreasuryNotSet");
      case "card-not-lost":
      case "card-unreadable": {
        const reason = build.kind === "card-not-lost" ? "compressed-card-back" : "compressed-card-unreadable";
        log("warn", reason, fields);
        tracking.lastReason = reason;
        return wait(now + settings.retryBaseSecs);
      }
      case "ready":
        return go({ kind: "send-forfeit" });
    }
  };

  const afterForfeit = (attempt: ForfeitAttempt): Decision => {
    if (attempt.kind === "failed") return forfeitFailed(attempt.error, attempt.programError);
    const lost = read.forfeitBuild?.lostCardOnly === true;
    log("info", lost ? "loan-lost-close-sent" : "loan-forfeit-sent", {
      ...forfeit,
      signature: attempt.signature,
      treasury: read.card?.config.treasury,
    });
    alert(
      "forfeit-sent",
      !lost
        ? `Kasor: Loan ${address} (Card ${loan.card}) was forfeited to the Treasury (signature ${attempt.signature}).`
        : loan.state === LoanState.Deposited
          ? `Kasor: Loan ${address} (Card ${loan.card}) was closed as lost before it was drawn: its compressed Card left the Custody for good, and nothing was lent (signature ${attempt.signature}).`
          : `Kasor: Loan ${address} (Card ${loan.card}) was closed as lost: its compressed Card left the Custody for good, and Kasor bears its principal (signature ${attempt.signature}).`,
      { signature: attempt.signature },
    );
    return go({ kind: "done" });
  };

  const afterSettleBuild = (build: SettleBuild, quote: CollectorCryptSettleQuote): Decision => {
    guessNotes(build);
    switch (build.kind) {
      case "cannot-be-moved":
        cannotBeMoved(build.failures);
        return conclude({ kind: "failed", reason: "rule-set-unusable" });
      case "could-not-ask":
        return go({ kind: "retry-job", cause: build.cause });
      case "policy-unreadable":
        log("warn", "policy-unreadable", { ...fields, error: build.detail });
        alert(
          "settle-failed",
          `Kasor: the Settle of Loan ${address} cannot be built: Collector Crypt's policy account cannot be read for the rent destination (${build.detail}). It is not forfeited for that; it needs a look.`,
        );
        return conclude({ kind: "failed", reason: "policy-unreadable" });
      case "memo-too-long":
        log("warn", "quote-memo-too-long", {
          ...fields,
          bytes: new TextEncoder().encode(quote.memo).length,
        });
        alert(
          "settle-failed",
          `Kasor: the Settle of Loan ${address} cannot be built: Collector Crypt's Quote has a memo over ${SHARED_PACKET_MEMO_MAX_LEN} bytes, which a pNFT or legacy Settle refuses. Nothing is sent and it is not forfeited for that; it needs a look.`,
        );
        return conclude({ kind: "failed", reason: "quote-memo-too-long" });
      case "ready":
        return go({ kind: "send-settle" });
    }
  };

  const afterSettle = (attempt: SettleAttempt, quote: CollectorCryptSettleQuote): Decision => {
    switch (attempt.kind) {
      case "sent":
        log("info", "loan-settled", {
          ...fields,
          signature: attempt.signature,
          price: quote.price,
          floor: loan.floor,
          recovering: askedAt >= Number(loan.recoveryAt),
        });
        return go({ kind: "done" });
      case "unconfirmed":
        log("warn", "settle-not-confirmed", {
          ...fields,
          signature: attempt.signature,
          error: attempt.error,
        });
        alert(
          "settle-not-confirmed",
          `Kasor: a Settle of Loan ${address} was sent (signature ${attempt.signature}) and has not been seen to confirm. No forfeit is sent for it until that is known.`,
          { signature: attempt.signature },
        );
        tracking.nextAt = askedAt + settings.retryBaseSecs;
        return conclude({ kind: "stopped", needsAPerson: false });
      case "failed": {
        const { error, programError } = attempt;
        log("warn", "settle-failed", { ...fields, error, programError });
        if (programError === LEGACY_CARD_FROZEN) {
          frozen();
          tracking.nextAt = askedAt + hour;
          return conclude({ kind: "stopped", needsAPerson: true });
        }
        tell.push({ kind: "check-balance", when: "after-failed-send" });
        const reason = `settle-failed${programError ? `:${programError}` : ""}`;
        const tooLarge = programError === TRANSACTION_TOO_LARGE;
        alert(
          tooLarge ? "transaction-too-large" : "settle-failed",
          tooLarge
            ? `Kasor: the Settle of Loan ${address} does not fit in one transaction (${error}) and was not sent. It is not forfeited for that; it needs a look.`
            : `Kasor: the Settle of Loan ${address} failed with a covering Quote (${reason}). It is not forfeited for that; it needs a look.`,
        );
        return conclude({ kind: "failed", reason });
      }
    }
  };

  const quoteStandardNotes = (quote: CollectorCryptSettleQuote) => {
    // The Quote's `standard` is not covered by its signature and no pNFT Quote from Collector Crypt has been recorded: what
    // the Bot acts on is the Loan's standard and the signed fields below. A Quote that says something else is told to a
    // person once, under its own alert kind, and is otherwise handled like any other.
    const said = (quote as { standard?: unknown }).standard;
    const standard = cardStandardOf(loan.standard);
    const wanted = standard && quoteStandardName(standard);
    if (standard === "pnft" ? said !== wanted : said !== undefined && said !== wanted) {
      log("warn", "quote-standard-unexpected", { ...fields, loanStandard: wanted, quoteStandard: said });
      alert(
        "quote-standard-unexpected",
        `Kasor: Collector Crypt's Quote for Loan ${address} says it is for "${String(said)}" and the Loan's Card is "${wanted}". The Bot goes by the Loan and the Quote's signed fields; this is the first Quote seen with this difference and needs a look.`,
      );
    }
  };

  const afterQuote = (answer: QuoteRead): Decision => {
    if (answer.kind === "unavailable") {
      const detail = { ...fields, cause: answer.cause, status: answer.status, detail: answer.detail };
      log(NEEDS_A_PERSON.has(answer.cause) ? "error" : "warn", "quote-unavailable", detail);
      return conclude({ kind: "unknown-quote", reason: answer.cause });
    }
    if (answer.kind === "unchecked") {
      quoteStandardNotes(answer.quote);
      return go({ kind: "retry-job", cause: answer.cause });
    }
    const { quote, problem } = answer;
    quoteStandardNotes(quote);
    const price = BigInt(quote.price);
    const debt = loan.principal + loan.fee;
    if (problem) {
      log("warn", "quote-invalid", { ...fields, problem, price: quote.price });
      if (SIGNING_PROBLEMS.has(problem)) {
        tracking.lastReason = `quote-invalid:${problem}`;
        alert(
          "quote-invalid",
          `Kasor: a Quote for Loan ${address} could not be validated (${problem}). If its price covers the debt the Bot still settles on it, because cc_buyback checks the Quote itself; a Quote below the debt is not treated as a refusal.`,
        );
      }
      if (price < debt) return conclude({ kind: "unknown-quote", reason: `quote-invalid:${problem}` });
    }
    const allowed = settleRule({
      callerIsPlayer: false,
      now: BigInt(Math.floor(askedAt)),
      deadline: loan.deadline,
      recoveryAt: loan.recoveryAt,
      price,
      debt,
      floor: loan.floor,
    });
    if (allowed.ok) return go({ kind: "build-settle", quote });
    switch (allowed.error) {
      case "OnlyPlayerBeforeDeadline":
        return conclude({ kind: "waiting", reason: "before-deadline", until: deadline });
      case "PriceBelowFloor":
        log("warn", "price-below-floor", {
          ...fields,
          price: quote.price,
          floor: loan.floor,
          recovering: askedAt >= Number(loan.recoveryAt),
        });
        return conclude({ kind: "waiting", reason: "price-below-floor", until: Number(loan.recoveryAt) });
      case "PriceBelowDebt":
      case "PriceDoesNotCoverDebt":
        log("warn", "price-below-debt", { ...fields, price: quote.price, debt });
        return conclude({ kind: "no-covering-quote", reason: "price-below-debt" });
      default: {
        const unmapped: never = allowed.error;
        return conclude({ kind: "failed", reason: `settle-refused:${unmapped}` });
      }
    }
  };

  /**
   * A compressed Card its Custody can never move again: a person is told, and the Loan is closed once a Forfeit opens.
   * Until then it is looked at every hour, so a Card that comes back is sold or forfeited as any other.
   */
  const lostCard = (): Decision => {
    const opensAt = forfeitAt(loan) + settings.forfeitSlackSecs;
    tracking.lastReason = "compressed-card-lost";
    if (lookedAt >= opensAt) return go({ kind: "build-lost-close" });
    log("warn", "compressed-card-lost", fields);
    alert(
      "compressed-card-lost",
      `Kasor: the compressed Card of Loan ${address} (${loan.card}) has left its Custody for good: Collector Crypt burned it, moved it away or made it non-transferable. Nothing can sell or return it. The Loan is closed as lost once a forfeiture would open, and Kasor bears the principal; ask Collector Crypt about it.`,
      { every: 86_400 },
    );
    return wait(Math.min(opensAt, now + hour));
  };

  /**
   * A Loan never drawn is looked at only for its compressed Card being lost: then it closes at once, as nothing was lent
   * and the Card's new owner may want to deposit it. Otherwise it is looked at again in an hour.
   */
  const undrawn = (): Decision => {
    const compressed = read.card?.compressed;
    if (!compressed || compressed.custodyMoves || compressed.lost !== "lost") return wait(now + hour);
    tracking.lastReason = "compressed-card-lost";
    return go({ kind: "build-lost-close" });
  };

  const afterCard = (card: ExitCard | null): Decision => {
    if (loan.state === LoanState.Deposited) return undrawn();
    const compressed = read.card?.compressed;
    if (compressed && !compressed.custodyMoves && compressed.lost === "lost") return lostCard();
    if (compressed && known.ccBuyback === "not-as-tested") {
      log("error", "cc-buyback-not-as-tested", fields);
      return cannotAct(
        "cc-buyback-changed",
        `Kasor: Loan ${address} is a compressed Card and the deployed cc_buyback is not (or not yet known to be) the program its Settle was tested against. Nothing is sent for it, not even a forfeiture, until that is settled.`,
      );
    }
    if (compressed && !compressed.custodyMoves && compressed.lost === "not-lost") {
      log("warn", "compressed-card-frozen", fields);
      tracking.lastReason = "compressed-card-frozen";
      alert(
        "compressed-card-frozen",
        `Kasor: the compressed Card of Loan ${address} (${loan.card}) is frozen in its Custody, so it can be neither sold nor forfeited. Nothing is sent for it until it is thawed; a person should look.`,
        { every: 86_400 },
      );
      return wait(now + hour);
    }
    if (card?.standard === "pnft" && !card.namesRuleSet)
      log("warn", "rule-set-unreadable", { loan: loan.card });
    if (card) return go({ kind: "request-quote" });
    log("warn", "card-unreadable", fields);
    tracking.lastReason = "card-unreadable";
    alert(
      "card-unreadable",
      `Kasor: the Card of Loan ${address} (${loan.card}) cannot be read: its account is missing or not the kind this Bot expects. Nothing is sent for it, not even a forfeiture; it needs a look.`,
    );
    return conclude({ kind: "failed", reason: "card-unreadable" });
  };

  const supported = (): Decision => {
    const standard = cardStandardOf(loan.standard);
    if (!standard) {
      log("error", "unsupported-standard", { ...fields, standard: loan.standard });
      return cannotAct(
        "unsupported-standard",
        `Kasor: Loan ${address} is of a kind of Card (${loan.standard}) this Bot does not know. Nothing is sent for it, not even a forfeiture; a person should look.`,
      );
    }
    const kind =
      standard === "pnft"
        ? "a programmable NFT"
        : standard === "legacy"
          ? "a legacy NFT"
          : "a compressed Card";
    if (standard === "compressed" && !known.compressedLookupTable) {
      log("error", "compressed-not-configured", fields);
      alert(
        "compressed-not-configured",
        `Kasor: Loan ${address} is ${kind} and this Bot has no lookup table for them (COMPRESSED_LOOKUP_TABLE). Its Settle does not fit without it, so it is not settled until the table is set; a forfeiture that fits is still sent when it is due.`,
      );
    } else if (standard !== "core" && standard !== "compressed" && !known.pnftLookupTable) {
      log("error", "pnft-not-configured", fields);
      alert(
        "pnft-not-configured",
        `Kasor: Loan ${address} is ${kind} and this Bot has no lookup table for them (PNFT_LOOKUP_TABLE). Its Settle does not fit without it, so it is not settled until the table is set; a forfeiture that fits is still sent when it is due.`,
      );
    }
    // A compressed Card is read first: closing a lost one calls no cc_buyback (`afterCard`).
    if (standard !== "core" && standard !== "compressed" && known.ccBuyback === "not-as-tested") {
      log("error", "cc-buyback-not-as-tested", fields);
      return cannotAct(
        "cc-buyback-changed",
        `Kasor: Loan ${address} is ${kind} and the deployed cc_buyback is not (or not yet known to be) the program its Settle was tested against. Nothing is sent for it, not even a forfeiture, until that is settled.`,
      );
    }
    return go({ kind: "read-card", standard });
  };

  const due = (): Decision => {
    if (lookedAt < deadline + settings.deadlineSlackSecs) return wait(deadline + settings.deadlineSlackSecs);
    if (known.stateUnreadable) return go({ kind: "reread-settle-state" });
    return supported();
  };

  if (read.nextLook) return afterNextLook(read.nextLook);
  if (read.forfeit) return afterForfeit(read.forfeit);
  if (read.forfeitBuild) return afterForfeitBuild(read.forfeitBuild);
  if (read.quote?.kind === "quote") {
    if (read.settle) return afterSettle(read.settle, read.quote.quote);
    if (read.settleBuild) return afterSettleBuild(read.settleBuild, read.quote.quote);
  }
  if (read.quote) return afterQuote(read.quote);
  if (read.card) return afterCard(read.card.card);
  if (read.settleState) {
    if (read.settleState === "unreadable")
      alert("settle-state-unreadable", settleStateUnreadableText(address));
    return supported();
  }
  if (read.pendingSettle) {
    if (read.pendingSettle.status === "failed") return due();
    log("warn", "settle-unresolved", {
      loan: address,
      card: loan.card,
      signature: read.pendingSettle.signature,
      status: read.pendingSettle.status,
    });
    return wait(now + settings.retryBaseSecs);
  }
  if (loan.state === LoanState.Deposited) return go({ kind: "read-card", standard: "compressed" });
  if (lookedAt >= Number(loan.windowEnd) && !tracking.alerted) {
    tracking.alerted = true;
    alert(
      "unsettled-at-window-end",
      `Kasor: Loan ${address} (Card ${loan.card}) was not settled before the end of its Buyback Window. Last reason: ${tracking.lastReason}.`,
    );
  }
  if (known.pendingSettle) return go({ kind: "check-pending-settle" });
  return due();
}
