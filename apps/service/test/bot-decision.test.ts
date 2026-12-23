import {
  type CollectorCryptSettleQuote,
  type ExitCard,
  forfeitStart,
  type Loan,
  LoanState,
  STANDARD_COMPRESSED,
  STANDARD_LEGACY,
  STANDARD_PNFT,
} from "@kasor/sdk";
import { address } from "@solana/kit";
import { describe, expect, it } from "vitest";
import {
  type Alert,
  type AlertEvent,
  type BotSettings,
  decide,
  type ForfeitAttempt,
  type ForfeitBuild,
  type Known,
  type LoanTracking,
  type QuoteRead,
  type Read,
  type SettleAttempt,
  type SettleBuild,
  type Tell,
} from "../src/bot-decision";
import type { QuoteFailure } from "../src/cc";
import { compressedLeaf, drawnLoan, FLOOR, SETTINGS, T0 } from "./bot-harness";
import { COLLECTION, devnetConfig, REAL_QUOTE, TREASURY_WALLET } from "./support";

const LOAN = address("4f1Ze79zgkrfKP8r9ApcRg17QsR5TWo3gPwP6drAwc1w");
const PLAYER = address("2MLihw14FcQM6araywX75XwmRsnPLwQvqHuEjWhU8zD5");
const RULE_SET = address("HZ5diKa4mpoTfoWvCqZcvs2bcx396VcDt7Agf62u66DV");

const DEADLINE = T0 + 600;
const DUE = DEADLINE + SETTINGS.deadlineSlackSecs;
const NOTICE = DEADLINE + 900;
const RECOVERY = T0 + 3_000;
const WINDOW_END = T0 + 3_600;
const START = Number(forfeitStart(BigInt(WINDOW_END), BigInt(T0 - 900)));
const SEND = START + SETTINGS.forfeitSlackSecs;
const DAY = 86_400;
const DEBT = 20_200_000n;

const CORE: ExitCard = { standard: "core", collection: COLLECTION };
const PNFT: ExitCard = { standard: "pnft", metadata: new Uint8Array(), namesRuleSet: true };
const LEGACY: ExitCard = { standard: "legacy" };
const PNFT_LOAN = { standard: STANDARD_PNFT };
const LEGACY_LOAN = { standard: STANDARD_LEGACY };
const COMPRESSED_LOAN = { standard: STANDARD_COMPRESSED };
const COMPRESSED: ExitCard = { standard: "compressed", compressed: compressedLeaf(LOAN) };
/** A compressed Card's Loan deposited and never drawn: nothing lent, no Deadline. */
const UNDRAWN = {
  ...COMPRESSED_LOAN,
  state: LoanState.Deposited,
  principal: 0n,
  fee: 0n,
  floor: 0n,
  drawnAt: 0n,
  deadline: 0n,
  windowEnd: 0n,
  recoveryAt: 0n,
};
/** The alert at the window's end has gone out, as for any Loan first looked at before it. */
const LATE = { alerted: true };

const quoted = (
  price: bigint | number,
  options: { problem?: string; standard?: string; memo?: string } = {},
): QuoteRead => {
  const { standard: _recorded, ...recorded } = REAL_QUOTE as typeof REAL_QUOTE & { standard?: string };
  return {
    kind: "quote",
    quote: {
      ...recorded,
      price: String(price),
      ...(options.standard === undefined ? {} : { standard: options.standard }),
      ...(options.memo === undefined ? {} : { memo: options.memo }),
    } as unknown as CollectorCryptSettleQuote,
    problem: options.problem ?? null,
  };
};
const unanswered = (cause: QuoteFailure, status = 503): QuoteRead => ({
  kind: "unavailable",
  cause,
  status,
  detail: cause,
});
const AT_FLOOR = quoted(FLOOR);
const UNDER_DEBT = quoted(DEBT - 1n);
const SENT = { kind: "sent", signature: "SIG" } as const;
const failed = (programError?: string, error = "simulation failed"): SettleAttempt & ForfeitAttempt => ({
  kind: "failed",
  error,
  ...(programError ? { programError } : {}),
});

const SETTLES = ["read-card", "request-quote", "build-settle", "send-settle", "done"];
const FORFEITS = ["read-card", "request-quote", "build-forfeit", "send-forfeit", "done"];
const ASKS = ["read-card", "request-quote"];

interface Story {
  story: string;
  at: number;
  /** Seconds the look's answers took: the clock when `decide` is asked is `at` plus this. */
  took?: number;
  /** Seconds the Config and Card reads took: Collector Crypt is asked at `at` plus this. */
  askedAfter?: number;
  loan?: Partial<Loan>;
  settings?: Partial<BotSettings>;
  tracking?: Partial<LoanTracking>;
  bot?: Partial<
    Pick<Known, "stateUnreadable" | "pnftLookupTable" | "compressedLookupTable" | "ccBuyback">
  > & {
    /** The Player left an address and the one message has not gone out. */
    messageDue?: boolean;
  };
  /** The status of a Settle written down as sent. */
  pending?: "confirmed" | "failed" | "unknown";
  settleState?: "readable" | "unreadable";
  card?: ExitCard | null;
  /** For a compressed Card: whether its Custody can move it, and if not, what reading it as lost found. */
  compressed?: NonNullable<Read["card"]>["compressed"];
  quote?: QuoteRead;
  settleBuild?: SettleBuild;
  settle?: SettleAttempt;
  forfeitBuild?: ForfeitBuild;
  forfeit?: ForfeitAttempt;
  /** Every next thing it names, in order. */
  does: string[];
  /** What it says, in order: a log line by its event, `ALERT <event>`, `CHECK BALANCE`, `MESSAGE`. */
  says: string[];
  leaves?: Partial<LoanTracking>;
  alert?: Partial<Alert> & { every?: number; says?: string };
  log?: { event: string; level?: string; fields?: Record<string, unknown> };
}

function known(story: Story, at: number, tracking: LoanTracking, read: Read, pendingSettle: boolean): Known {
  return {
    address: LOAN,
    loan: drawnLoan(PLAYER, story.loan),
    lookedAt: at,
    now: at + (story.took ?? 0),
    settings: { ...SETTINGS, ...story.settings },
    tracking,
    pendingSettle,
    stateUnreadable: story.bot?.stateUnreadable ?? false,
    pnftLookupTable: story.bot?.pnftLookupTable ?? true,
    compressedLookupTable: story.bot?.compressedLookupTable ?? true,
    ccBuyback: story.bot?.ccBuyback ?? "unwatched",
    read,
  };
}

/** One look at the Loan, as the Bot's loop does it: each thing `decide` names is answered from the story. */
function look(story: Story, at = story.at, before?: LoanTracking) {
  const loan = drawnLoan(PLAYER, story.loan);
  let tracking: LoanTracking = before ?? {
    alerted: false,
    nextAt: Number(loan.deadline) + SETTINGS.deadlineSlackSecs,
    attempts: 0,
    lastReason: "none",
    ...story.tracking,
  };
  const read: Read = {};
  const does: string[] = [];
  const tell: Tell[] = [];
  let pendingSettle = story.pending !== undefined;
  let stateUnreadable = story.bot?.stateUnreadable ?? false;
  for (;;) {
    const decision = decide({ ...known(story, at, tracking, read, pendingSettle), stateUnreadable });
    tracking = decision.tracking;
    tell.push(...decision.tell);
    does.push(decision.next.kind);
    switch (decision.next.kind) {
      case "check-pending-settle":
        read.pendingSettle = { signature: "PENDING", status: story.pending ?? "unknown" };
        pendingSettle = story.pending !== "failed";
        break;
      case "reread-settle-state":
        read.settleState = story.settleState ?? "readable";
        stateUnreadable = read.settleState === "unreadable";
        break;
      case "read-card":
        read.card = {
          config: devnetConfig(PLAYER),
          card: story.card === undefined ? CORE : story.card,
          ...(story.compressed ? { compressed: story.compressed } : {}),
        };
        break;
      case "request-quote":
        if (!story.quote) throw new Error("the story does not say what Collector Crypt answers");
        read.quote = { ...story.quote, askedAt: at + (story.askedAfter ?? 0) };
        break;
      case "build-settle":
        read.settleBuild = story.settleBuild ?? { kind: "ready" };
        break;
      case "build-forfeit":
        read.forfeitBuild = { ...(story.forfeitBuild ?? { kind: "ready" as const }), startedAt: at };
        break;
      case "build-lost-close":
        read.forfeitBuild = {
          ...(story.forfeitBuild ?? { kind: "ready" as const }),
          startedAt: at,
          lostCardOnly: true,
        };
        break;
      case "plan-next-look":
        // The loop's last question, the same in every story that ends in a retry: left out of `does`.
        does.pop();
        read.nextLook = {
          reason: decision.next.reason,
          noLaterThan: decision.next.noLaterThan,
          messageDue: decision.next.readMessageDue && (story.bot?.messageDue ?? false),
          random: 0.5,
        };
        break;
      case "send-settle":
        read.settle = story.settle ?? SENT;
        break;
      case "send-forfeit":
        read.forfeit = story.forfeit ?? SENT;
        break;
      default:
        return { does, tell, tracking };
    }
  }
}

const said = (tell: Tell[]) =>
  tell.map((item) => {
    if (item.kind === "log") return item.event;
    if (item.kind === "alert") return `ALERT ${item.alert.event}`;
    return item.kind === "check-balance" ? "CHECK BALANCE" : "MESSAGE";
  });

const QUOTE_FAILURES: [QuoteFailure, "warn" | "error"][] = [
  ["api-down", "warn"],
  ["rate-limited", "warn"],
  ["insufficient-float", "warn"],
  ["busy", "warn"],
  ["card-invalid", "error"],
  ["not-owner", "error"],
  ["signer-mismatch", "error"],
  ["rejected", "error"],
];
const SIGNING_PROBLEMS = [
  "policy-unreadable",
  "not-signed-by-the-policy-signer",
  "signature-invalid",
  "not-for-this-custody",
];
const OTHER_PROBLEMS = ["price-not-positive", "expired"];
const GUESSED = { guess: { found: { ruleSet: RULE_SET } } };
const SWITCH = { forfeitWhenUnknownAfterSecs: DAY };

const WAITING: Story[] = [
  {
    story: "before the Deadline: wait for it, plus the slack",
    at: DEADLINE - 300,
    does: ["wait"],
    says: [],
    leaves: { nextAt: DUE, attempts: 0 },
  },
  {
    story: "at the Deadline, inside the slack: still wait",
    at: DEADLINE + 1,
    does: ["wait"],
    says: [],
    leaves: { nextAt: DUE },
  },
  {
    story: "a pNFT Loan a second before the slack ends: wait",
    at: DEADLINE + 1,
    loan: PNFT_LOAN,
    does: ["wait"],
    says: [],
  },
  {
    story: "a legacy Loan a second before the slack ends: wait",
    at: DEADLINE + 1,
    loan: LEGACY_LOAN,
    does: ["wait"],
    says: [],
  },
];

const SETTLING: Story[] = [
  ...[FLOOR, FLOOR + 1n, 99_000_000n].map(
    (price): Story => ({
      story: `Deadline passed, Quote of ${price} at or above the Floor: Settle`,
      at: DUE,
      quote: quoted(price),
      does: SETTLES,
      says: ["loan-settled"],
      log: {
        event: "loan-settled",
        level: "info",
        fields: { signature: "SIG", price: String(price), floor: FLOOR, recovering: false, attempt: 1 },
      },
    }),
  ),
  {
    story: "Quote one base unit under the Floor before the Recovery Time: say so, look again at the backoff",
    at: DUE,
    quote: quoted(FLOOR - 1n),
    does: [...ASKS, "wait"],
    says: ["price-below-floor"],
    leaves: { nextAt: DUE + 15, attempts: 1, lastReason: "price-below-floor", unknownSince: undefined },
    log: {
      event: "price-below-floor",
      level: "warn",
      fields: { price: String(FLOOR - 1n), floor: FLOOR, recovering: false },
    },
  },
  {
    story: "Quote under the Floor, Recovery Time sooner than the backoff: look again at the Recovery Time",
    at: DUE,
    loan: { recoveryAt: BigInt(T0 + 610) },
    quote: quoted(FLOOR - 1n),
    does: [...ASKS, "wait"],
    says: ["price-below-floor"],
    leaves: { nextAt: T0 + 610 },
  },
  {
    story: "a second before the Recovery Time, Quote at the debt: wait",
    at: T0 + 609,
    loan: { recoveryAt: BigInt(T0 + 610) },
    quote: quoted(DEBT),
    does: [...ASKS, "wait"],
    says: ["price-below-floor"],
  },
  {
    story: "from the Recovery Time, Quote at the debt and under the Floor: Settle",
    at: T0 + 610,
    loan: { recoveryAt: BigInt(T0 + 610) },
    quote: quoted(DEBT),
    does: SETTLES,
    says: ["loan-settled"],
    log: { event: "loan-settled", fields: { price: String(DEBT), recovering: true } },
  },
  {
    story: "after the Recovery Time, Quote one base unit under the debt: no Settle",
    at: T0 + 700,
    loan: { recoveryAt: BigInt(T0 + 610) },
    quote: UNDER_DEBT,
    does: [...ASKS, "wait"],
    says: ["price-below-debt"],
    leaves: { lastReason: "price-below-debt", attempts: 1 },
    log: { event: "price-below-debt", level: "warn", fields: { price: String(DEBT - 1n), debt: DEBT } },
  },
  {
    story:
      "a Floor under the debt, Quote between the two before the Recovery Time: it does not cover, no Settle",
    at: DUE,
    loan: { floor: 20_000_000n },
    quote: quoted(20_100_000n),
    does: [...ASKS, "wait"],
    says: ["price-below-debt"],
    leaves: { lastReason: "price-below-debt", unknownSince: undefined },
  },
  {
    story: "a pNFT Loan, Quote under the Floor before the Recovery Time: wait, as for a Core Card",
    at: DUE + 1,
    loan: PNFT_LOAN,
    card: PNFT,
    quote: quoted(21_000_000n, { standard: "pnft" }),
    does: [...ASKS, "wait"],
    says: ["price-below-floor"],
  },
  {
    story: "a pNFT Loan, the same Quote from the Recovery Time: Settle",
    at: RECOVERY + 1,
    loan: PNFT_LOAN,
    card: PNFT,
    quote: quoted(21_000_000n, { standard: "pnft" }),
    does: SETTLES,
    says: ["loan-settled"],
  },
  {
    story: "a legacy Loan, Quote under the Floor before the Recovery Time: wait",
    at: DUE + 1,
    loan: LEGACY_LOAN,
    card: LEGACY,
    quote: quoted(27_000_000n, { standard: "nft" }),
    does: [...ASKS, "wait"],
    says: ["price-below-floor"],
  },
  {
    story: "a legacy Loan, the same Quote from the Recovery Time: Settle",
    at: RECOVERY + 1,
    loan: LEGACY_LOAN,
    card: LEGACY,
    quote: quoted(27_000_000n, { standard: "nft" }),
    does: SETTLES,
    says: ["loan-settled"],
  },
  {
    story: "Quote covers the debt at the forfeiture time: Settle, never a Forfeit",
    at: SEND,
    tracking: LATE,
    quote: quoted(DEBT),
    does: SETTLES,
    says: ["loan-settled"],
  },
  {
    story: "a pNFT Loan, covering Quote past the forfeiture time: Settle",
    at: SEND + 10,
    tracking: LATE,
    loan: PNFT_LOAN,
    card: PNFT,
    quote: quoted(FLOOR, { standard: "pnft" }),
    does: SETTLES,
    says: ["loan-settled"],
  },
  {
    story: "a legacy Loan, covering Quote past the forfeiture time: Settle",
    at: SEND + 10,
    tracking: LATE,
    loan: LEGACY_LOAN,
    card: LEGACY,
    quote: quoted(FLOOR, { standard: "nft" }),
    does: SETTLES,
    says: ["loan-settled"],
  },
  {
    story: "the Settle Bot asked before the Deadline is told to wait for it (the shell never asks then)",
    at: DEADLINE - 1,
    settings: { deadlineSlackSecs: -5 },
    quote: AT_FLOOR,
    does: [...ASKS, "wait"],
    says: [],
    leaves: { lastReason: "before-deadline", nextAt: DEADLINE },
  },
];

const SLOW_ANSWERS: Story[] = [
  {
    story:
      "a look begun a second before the forfeiture time plus slack, Quote under the debt two seconds later: no Forfeit in this look",
    at: SEND - 1,
    took: 2,
    tracking: LATE,
    quote: UNDER_DEBT,
    does: [...ASKS, "wait"],
    says: ["price-below-debt", "MESSAGE"],
  },
  {
    story:
      "a look begun a second before the Recovery Time, Quote at the debt two seconds later: no Settle in this look",
    at: RECOVERY - 1,
    took: 2,
    quote: quoted(DEBT),
    does: [...ASKS, "wait"],
    says: ["price-below-floor", "MESSAGE"],
    log: { event: "price-below-floor", fields: { recovering: false } },
  },
  {
    story:
      "a look begun a second before the operator's switch time, no answer two seconds later: held in this look",
    at: SEND + DAY - 1,
    took: 2,
    tracking: { ...LATE, unknownSince: SEND },
    settings: { forfeitWhenUnknownAfterSecs: DAY },
    quote: unanswered("api-down"),
    does: [...ASKS, "wait"],
    says: ["quote-unavailable", "MESSAGE", "forfeit-held-unknown-quote", "ALERT forfeit-held-unknown-quote"],
  },
  {
    story:
      "the first unanswered look took five seconds: the run of unknown answers counts from when the look began",
    at: DUE,
    took: 5,
    quote: unanswered("api-down"),
    does: [...ASKS, "wait"],
    says: ["quote-unavailable"],
    leaves: { unknownSince: DUE, nextAt: DUE + 5 + 15 },
  },
  {
    story:
      "checking the Quote threw: what it says of its standard is still told, then the Loan's job is retried",
    at: DUE,
    quote: {
      kind: "unchecked",
      quote: (quoted(FLOOR, { standard: "pnft" }) as Extract<QuoteRead, { kind: "quote" }>).quote,
      cause: new Error("bad base64"),
    },
    does: [...ASKS, "retry-job"],
    says: ["quote-standard-unexpected", "ALERT quote-standard-unexpected"],
  },
];

const WHICH_CLOCK: Story[] = [
  {
    story:
      "the Config and Card reads cross the Recovery Time: the Quote is judged at the time it was asked for, so Settle",
    at: RECOVERY - 1,
    askedAfter: 2,
    took: 3,
    quote: quoted(21_000_000n),
    does: SETTLES,
    says: ["loan-settled"],
    log: { event: "loan-settled", fields: { recovering: true } },
  },
  {
    story:
      "a Settle that took 20 seconds and did not confirm: looked at again 15 seconds after the Quote was asked for",
    at: DUE,
    took: 20,
    quote: AT_FLOOR,
    settle: { kind: "unconfirmed", signature: "UNC", error: "not confirmed" },
    does: [...ASKS, "build-settle", "send-settle", "wait"],
    says: ["settle-not-confirmed", "ALERT settle-not-confirmed"],
    leaves: { nextAt: DUE + 15 },
  },
  {
    story:
      "a Settle that took 20 seconds and found the Card frozen: looked at again an hour after the Quote was asked for",
    at: DUE + 1,
    took: 20,
    loan: LEGACY_LOAN,
    card: LEGACY,
    quote: quoted(FLOOR, { standard: "nft" }),
    settle: failed("LegacyCardFrozen", "frozen"),
    does: [...ASKS, "build-settle", "send-settle", "hold"],
    says: ["settle-failed", "ALERT legacy-card-frozen"],
    leaves: { nextAt: DUE + 1 + 3_600 },
  },
  {
    story: "a Forfeit that took 20 seconds to be refused as not open: tried again a minute after it began",
    at: SEND,
    took: 20,
    tracking: LATE,
    quote: UNDER_DEBT,
    forfeit: failed("ForfeitNotOpen"),
    does: [...ASKS, "build-forfeit", "send-forfeit", "wait"],
    says: ["price-below-debt", "MESSAGE", "forfeit-not-open-yet"],
    leaves: { nextAt: SEND + 60 },
  },
  {
    story:
      "a failed Settle whose answers cross the window's end: the retry is counted from the clock at the end, so the Grace Period's wait",
    at: WINDOW_END - 1,
    took: 2,
    quote: AT_FLOOR,
    settle: failed("AllowanceExhausted"),
    does: [...ASKS, "build-settle", "send-settle", "wait"],
    says: ["settle-failed", "CHECK BALANCE", "ALERT settle-failed", "MESSAGE"],
    leaves: { nextAt: WINDOW_END + 1 + SETTINGS.graceRetrySecs },
  },
];

const NO_ANSWER: Story[] = [
  ...QUOTE_FAILURES.map(
    ([cause, level]): Story => ({
      story: `Collector Crypt answers ${cause} at the Deadline: a ${level}, no send, look again at the backoff`,
      at: DUE,
      quote: unanswered(cause),
      does: [...ASKS, "wait"],
      says: ["quote-unavailable"],
      leaves: { nextAt: DUE + 15, attempts: 1, lastReason: cause, unknownSince: DUE },
      log: { event: "quote-unavailable", level, fields: { cause, status: 503, detail: cause, attempt: 1 } },
    }),
  ),
  ...[15, 30, 60, 120, 240, 300, 300, 300].map(
    (wait, attempts): Story => ({
      story: `no answer for the ${attempts + 1}th time in a row: look again ${wait} seconds later`,
      at: DUE,
      loan: { windowEnd: BigInt(T0 + 100_000) },
      tracking: { attempts },
      quote: unanswered("api-down", 0),
      does: [...ASKS, "wait"],
      says: ["quote-unavailable"],
      leaves: { nextAt: DUE + wait, attempts: attempts + 1 },
    }),
  ),
  {
    story: "no answer close to the window's end: never look later than the window's end",
    at: T0 + 117,
    loan: { deadline: BigInt(T0 + 100), windowEnd: BigInt(T0 + 130) },
    tracking: { attempts: 1 },
    quote: unanswered("api-down", 0),
    does: [...ASKS, "wait"],
    says: ["quote-unavailable"],
    leaves: { nextAt: T0 + 130 },
  },
  {
    story: "a Quote Collector Crypt sent with an unreadable price is no answer, not a refusal: no Forfeit",
    at: SEND,
    tracking: LATE,
    quote: { kind: "unavailable", cause: "api-down", status: 200, detail: "unreadable Quote price abc" },
    does: [...ASKS, "wait"],
    says: ["quote-unavailable", "MESSAGE", "forfeit-held-unknown-quote", "ALERT forfeit-held-unknown-quote"],
  },
];

const WINDOW: Story[] = [
  {
    story: "the window ends with the Loan unsettled: one alert with the last reason, then ask as usual",
    at: WINDOW_END,
    tracking: { attempts: 9, lastReason: "insufficient-float" },
    quote: unanswered("insufficient-float"),
    does: [...ASKS, "wait"],
    says: ["ALERT unsettled-at-window-end", "quote-unavailable", "MESSAGE"],
    leaves: { alerted: true, nextAt: WINDOW_END + SETTINGS.graceRetrySecs },
    alert: {
      event: "unsettled-at-window-end",
      loan: LOAN,
      player: PLAYER,
      principal: "20000000",
      fee: "200000",
      floor: String(FLOOR),
      deadline: DEADLINE,
      windowEnd: WINDOW_END,
      attempts: 9,
      lastReason: "insufficient-float",
      says: "was not settled before the end of its Buyback Window. Last reason: insufficient-float.",
    },
  },
  {
    story: "after the window's end, already alerted: no second alert, look again a few times a day",
    at: WINDOW_END + 500,
    tracking: LATE,
    settings: { graceRetrySecs: 3_600 },
    quote: unanswered("insufficient-float"),
    does: [...ASKS, "wait"],
    says: ["quote-unavailable", "MESSAGE"],
    leaves: { nextAt: WINDOW_END + 500 + 3_600 },
  },
  {
    story: "the Bot first sees the Loan after its window ended: the alert, then a Settle on a covering Quote",
    at: T0,
    loan: { deadline: BigInt(T0 - 5_000), windowEnd: BigInt(T0 - 10) },
    quote: AT_FLOOR,
    does: SETTLES,
    says: ["ALERT unsettled-at-window-end", "loan-settled"],
    alert: { event: "unsettled-at-window-end", lastReason: "none" },
  },
  {
    story: "Collector Crypt pays late, in the Grace Period: Settle, no new alert",
    at: WINDOW_END + 2 * DAY,
    tracking: LATE,
    quote: AT_FLOOR,
    does: SETTLES,
    says: ["loan-settled"],
  },
];

const PENDING: Story[] = [
  {
    story: "a Settle was sent and its status is unknown, forfeiture time passed: nothing is sent",
    at: SEND,
    tracking: LATE,
    pending: "unknown",
    does: ["check-pending-settle", "wait"],
    says: ["settle-unresolved"],
    leaves: { nextAt: SEND + 15, attempts: 0 },
    log: { event: "settle-unresolved", level: "warn", fields: { signature: "PENDING", status: "unknown" } },
  },
  {
    story: "a Settle was sent and confirmed, the Loan still reads as open: wait for the chain to show it",
    at: DUE,
    pending: "confirmed",
    does: ["check-pending-settle", "wait"],
    says: ["settle-unresolved"],
    leaves: { nextAt: DUE + 15 },
  },
  {
    story: "the sent Settle expired without landing, Quote under the debt, forfeiture time passed: Forfeit",
    at: SEND,
    tracking: LATE,
    pending: "failed",
    quote: UNDER_DEBT,
    does: ["check-pending-settle", ...FORFEITS],
    says: ["price-below-debt", "MESSAGE", "loan-forfeit-sent", "ALERT forfeit-sent"],
  },
  {
    story: "the sent Settle expired without landing, before the Deadline: wait for the Deadline",
    at: DEADLINE - 10,
    pending: "failed",
    does: ["check-pending-settle", "wait"],
    says: [],
    leaves: { nextAt: DUE },
  },
];

const SETTLE_ATTEMPTS: Story[] = [
  // Only a person can fix these two, and a Settle may still land once they do: told by name, then asked at the slowest
  // pace, never forfeited.
  ...["InvalidDestinationToken", "InvalidCollection"].map(
    (name): Story => ({
      story: `Collector Crypt keeps refusing the Card's delivery or collection (${name}): told by name, the slowest retry`,
      at: DUE,
      tracking: { attempts: 20 },
      loan: PNFT_LOAN,
      card: PNFT,
      quote: quoted(FLOOR, { standard: "pnft" }),
      settle: failed(name),
      does: [...ASKS, "build-settle", "send-settle", "wait"],
      says: ["settle-failed", "CHECK BALANCE", "ALERT settle-failed"],
      leaves: { nextAt: DUE + SETTINGS.retryMaxSecs, attempts: 21, lastReason: `settle-failed:${name}` },
      alert: { event: "settle-failed", says: `(settle-failed:${name}). It is not forfeited` },
    }),
  ),
  {
    story: "the Settle fails with a program error: logged by its name, the balance checked, alerted, retried",
    at: DUE,
    quote: AT_FLOOR,
    settle: failed("OnlyPlayerBeforeDeadline"),
    does: [...ASKS, "build-settle", "send-settle", "wait"],
    says: ["settle-failed", "CHECK BALANCE", "ALERT settle-failed"],
    leaves: { nextAt: DUE + 15, attempts: 1, lastReason: "settle-failed:OnlyPlayerBeforeDeadline" },
    log: {
      event: "settle-failed",
      level: "warn",
      fields: { error: "simulation failed", programError: "OnlyPlayerBeforeDeadline" },
    },
    alert: {
      event: "settle-failed",
      attempts: 0,
      lastReason: "none",
      says: "failed with a covering Quote (settle-failed:OnlyPlayerBeforeDeadline). It is not forfeited",
    },
  },
  {
    story: "the Settle fails with no program error: the reason is plain settle-failed",
    at: DUE,
    quote: AT_FLOOR,
    settle: failed(undefined, "blockhash not found"),
    does: [...ASKS, "build-settle", "send-settle", "wait"],
    says: ["settle-failed", "CHECK BALANCE", "ALERT settle-failed"],
    leaves: { lastReason: "settle-failed" },
  },
  {
    story: "the Settle does not fit in one transaction: its own alert, with the size",
    at: DUE,
    loan: PNFT_LOAN,
    card: PNFT,
    quote: quoted(FLOOR, { standard: "pnft" }),
    settle: failed("transaction-too-large", "the transaction is 1290 bytes, over the 1232 byte limit"),
    does: [...ASKS, "build-settle", "send-settle", "wait"],
    says: ["settle-failed", "CHECK BALANCE", "ALERT transaction-too-large"],
    leaves: { lastReason: "settle-failed:transaction-too-large" },
    alert: {
      event: "transaction-too-large",
      says: "does not fit in one transaction (the transaction is 1290 bytes, over the 1232 byte limit) and was not sent. It is not forfeited",
    },
  },
  {
    story:
      "the Settle keeps failing with a covering Quote past the forfeiture time: held, a person told, no Forfeit",
    at: SEND,
    tracking: LATE,
    quote: AT_FLOOR,
    settle: failed("AllowanceExhausted"),
    does: [...ASKS, "build-settle", "send-settle", "wait"],
    says: [
      "settle-failed",
      "CHECK BALANCE",
      "ALERT settle-failed",
      "MESSAGE",
      "ALERT forfeit-held-covering-quote",
    ],
    leaves: { unknownSince: undefined },
    alert: {
      event: "forfeit-held-covering-quote",
      lastReason: "settle-failed:AllowanceExhausted",
      says: "a covering Quote exists whose Settle keeps failing (settle-failed:AllowanceExhausted). It is not forfeited",
    },
  },
  {
    story:
      "the Settle was sent and not seen to confirm: alert with its signature, look again soon, no retry counted",
    at: DUE,
    quote: AT_FLOOR,
    settle: { kind: "unconfirmed", signature: "UNC", error: "not confirmed" },
    does: [...ASKS, "build-settle", "send-settle", "wait"],
    says: ["settle-not-confirmed", "ALERT settle-not-confirmed"],
    leaves: { nextAt: DUE + 15, attempts: 0, lastReason: "none" },
    alert: { event: "settle-not-confirmed", signature: "UNC", says: "was sent (signature UNC)" },
    log: {
      event: "settle-not-confirmed",
      level: "warn",
      fields: { signature: "UNC", error: "not confirmed" },
    },
  },
  {
    story: "the Settle was sent and not seen to confirm past the forfeiture time: no Forfeit",
    at: SEND,
    tracking: LATE,
    loan: PNFT_LOAN,
    card: PNFT,
    quote: quoted(FLOOR, { standard: "pnft" }),
    settle: { kind: "unconfirmed", signature: "UNC", error: "not confirmed" },
    does: [...ASKS, "build-settle", "send-settle", "wait"],
    says: ["settle-not-confirmed", "ALERT settle-not-confirmed", "MESSAGE"],
  },
  {
    story: "a legacy Settle refused with LegacyCardFrozen: its own alert, held for an hour, no backoff retry",
    at: DUE + 1,
    loan: LEGACY_LOAN,
    card: LEGACY,
    quote: quoted(FLOOR, { standard: "nft" }),
    settle: failed("LegacyCardFrozen", "frozen"),
    does: [...ASKS, "build-settle", "send-settle", "hold"],
    says: ["settle-failed", "ALERT legacy-card-frozen"],
    leaves: { nextAt: DUE + 1 + 3_600, attempts: 0, lastReason: "legacy-card-frozen" },
    alert: {
      event: "legacy-card-frozen",
      says: "frozen in Custody (Loan 4f1Ze79zgkrfKP8r9ApcRg17QsR5TWo3gPwP6drAwc1w): Token Metadata may have changed; a person must look.",
    },
  },
  {
    story: "a frozen legacy Card past the forfeiture time: held, no Forfeit",
    at: SEND + 10,
    tracking: LATE,
    loan: LEGACY_LOAN,
    card: LEGACY,
    quote: quoted(FLOOR, { standard: "nft" }),
    settle: failed("LegacyCardFrozen", "frozen"),
    does: [...ASKS, "build-settle", "send-settle", "hold"],
    says: ["settle-failed", "ALERT legacy-card-frozen", "MESSAGE"],
  },
  {
    story: "the Settle cannot be built, the policy cannot be read: alerted as a failed Settle",
    at: DUE + 1,
    loan: LEGACY_LOAN,
    card: LEGACY,
    quote: quoted(FLOOR, { standard: "nft" }),
    settleBuild: { kind: "policy-unreadable", detail: "the policy account could not be read" },
    does: [...ASKS, "build-settle", "wait"],
    says: ["policy-unreadable", "ALERT settle-failed"],
    leaves: { lastReason: "policy-unreadable", attempts: 1 },
    log: {
      event: "policy-unreadable",
      level: "warn",
      fields: { error: "the policy account could not be read" },
    },
    alert: {
      event: "settle-failed",
      says: "policy account cannot be read for the rent destination (the policy account could not be read)",
    },
  },
  {
    story: "the policy cannot be read past the forfeiture time: held, no Forfeit",
    at: SEND + 10,
    tracking: LATE,
    loan: LEGACY_LOAN,
    card: LEGACY,
    quote: quoted(FLOOR, { standard: "nft" }),
    settleBuild: { kind: "policy-unreadable", detail: "the policy account could not be read" },
    does: [...ASKS, "build-settle", "wait"],
    says: ["policy-unreadable", "ALERT settle-failed", "MESSAGE", "ALERT forfeit-held-covering-quote"],
  },
  {
    story: "the Quote's memo is too long for a pNFT Settle: alerted with its bytes, nothing sent",
    at: DUE + 1,
    loan: PNFT_LOAN,
    card: PNFT,
    quote: quoted(FLOOR, { standard: "pnft", memo: "é".repeat(51) }),
    settleBuild: { kind: "memo-too-long" },
    does: [...ASKS, "build-settle", "wait"],
    says: ["quote-memo-too-long", "ALERT settle-failed"],
    leaves: { lastReason: "quote-memo-too-long" },
    log: { event: "quote-memo-too-long", level: "warn", fields: { bytes: 102 } },
    alert: { event: "settle-failed", says: "has a memo over 100 bytes" },
  },
  {
    story: "a memo too long past the forfeiture time: held, never a reason to forfeit",
    at: SEND + 10,
    tracking: LATE,
    loan: LEGACY_LOAN,
    card: LEGACY,
    quote: quoted(FLOOR, { standard: "nft", memo: "m".repeat(101) }),
    settleBuild: { kind: "memo-too-long" },
    does: [...ASKS, "build-settle", "wait"],
    says: ["quote-memo-too-long", "ALERT settle-failed", "MESSAGE", "ALERT forfeit-held-covering-quote"],
  },
  {
    story:
      "the rule set was a guess and the Foundation one simulated cleanly: say so, and the Settle is sent",
    at: DUE + 1,
    loan: PNFT_LOAN,
    card: { ...PNFT, namesRuleSet: false },
    quote: quoted(FLOOR, { standard: "pnft" }),
    settleBuild: { ...GUESSED, kind: "ready" },
    does: SETTLES,
    says: [
      "rule-set-unreadable",
      "ALERT rule-set-unreadable",
      "rule-set-found-by-simulation",
      "loan-settled",
    ],
    log: { event: "rule-set-found-by-simulation", level: "info", fields: { loan: LOAN, ruleSet: RULE_SET } },
    alert: { event: "rule-set-unreadable", says: "It tries the Foundation rule set and then none" },
  },
  {
    story: "the guessed rule set failed in another program: warned, and what was built is sent all the same",
    at: DUE + 1,
    loan: PNFT_LOAN,
    card: { ...PNFT, namesRuleSet: false },
    quote: quoted(FLOOR, { standard: "pnft" }),
    settleBuild: {
      guess: { found: { ruleSet: RULE_SET, failedElsewhere: { error: "refused", failedProgram: PLAYER } } },
      kind: "ready",
    },
    does: SETTLES,
    says: ["rule-set-unreadable", "ALERT rule-set-unreadable", "simulation-failed-elsewhere", "loan-settled"],
    log: {
      event: "simulation-failed-elsewhere",
      level: "warn",
      fields: { loan: LOAN, error: "refused", failedProgram: PLAYER },
    },
  },
  {
    story: "neither rule set simulates cleanly: the Card cannot be moved, nothing is sent",
    at: DUE + 1,
    loan: PNFT_LOAN,
    card: { ...PNFT, namesRuleSet: false },
    quote: quoted(FLOOR, { standard: "pnft" }),
    settleBuild: {
      guess: {},
      kind: "cannot-be-moved",
      failures: ["rule set: RuleSetMismatch", "no rule set: no"],
    },
    does: [...ASKS, "build-settle", "wait"],
    says: [
      "rule-set-unreadable",
      "ALERT rule-set-unreadable",
      "card-cannot-be-moved",
      "ALERT card-cannot-be-moved",
    ],
    leaves: { lastReason: "rule-set-unusable", attempts: 1 },
    log: {
      event: "card-cannot-be-moved",
      level: "error",
      fields: { loan: LOAN, failures: ["rule set: RuleSetMismatch", "no rule set: no"] },
    },
    alert: {
      event: "card-cannot-be-moved",
      lastReason: "card-cannot-be-moved",
      says: "simulates cleanly (rule set: RuleSetMismatch; no rule set: no). Nothing is sent",
    },
  },
  {
    story: "a Card that cannot be moved past the forfeiture time, covering Quote: held, no Forfeit",
    at: SEND,
    tracking: LATE,
    loan: PNFT_LOAN,
    card: { ...PNFT, namesRuleSet: false },
    quote: quoted(FLOOR, { standard: "pnft" }),
    settleBuild: { guess: {}, kind: "cannot-be-moved", failures: ["no rule set: no"] },
    does: [...ASKS, "build-settle", "wait"],
    says: [
      "rule-set-unreadable",
      "ALERT rule-set-unreadable",
      "card-cannot-be-moved",
      "ALERT card-cannot-be-moved",
      "MESSAGE",
      "ALERT forfeit-held-covering-quote",
    ],
  },
  {
    story: "the network could not be asked while the Settle was built: the Loan's job is retried",
    at: DUE,
    quote: AT_FLOOR,
    settleBuild: { kind: "could-not-ask", cause: new Error("rpc down") },
    does: [...ASKS, "build-settle", "retry-job"],
    says: [],
    leaves: { attempts: 0, lastReason: "none" },
  },
  {
    story:
      "the network could not be asked while a rule set was being guessed: the alert first, then the retry",
    at: DUE + 1,
    loan: PNFT_LOAN,
    card: { ...PNFT, namesRuleSet: false },
    quote: quoted(FLOOR, { standard: "pnft" }),
    settleBuild: { guess: {}, kind: "could-not-ask", cause: new Error("rpc down") },
    does: [...ASKS, "build-settle", "retry-job"],
    says: ["rule-set-unreadable", "ALERT rule-set-unreadable"],
  },
];

const CARDS: Story[] = [
  {
    story: "the Card cannot be read: alerted, nothing asked of Collector Crypt",
    at: DUE,
    card: null,
    does: ["read-card", "wait"],
    says: ["card-unreadable", "ALERT card-unreadable"],
    leaves: { lastReason: "card-unreadable", attempts: 1, nextAt: DUE + 15 },
    alert: { event: "card-unreadable", lastReason: "card-unreadable", says: "cannot be read" },
  },
  {
    story: "the Card cannot be read past the forfeiture time: no Forfeit, and no held-forfeiture alert",
    at: SEND + 10,
    tracking: LATE,
    loan: PNFT_LOAN,
    card: null,
    does: ["read-card", "wait"],
    says: ["card-unreadable", "ALERT card-unreadable", "MESSAGE"],
  },
  {
    story: "a pNFT whose Metadata names no rule set the Bot can read, and no answer: a warning, no alert yet",
    at: DUE + 1,
    loan: PNFT_LOAN,
    card: { ...PNFT, namesRuleSet: false },
    quote: unanswered("rate-limited", 429),
    does: [...ASKS, "wait"],
    says: ["rule-set-unreadable", "quote-unavailable"],
    log: { event: "rule-set-unreadable", level: "warn", fields: { loan: drawnLoan(PLAYER).card } },
  },
];

const COMPRESSED_CARDS: Story[] = [
  {
    story: "a compressed Card its Custody holds: settled as any other",
    at: DUE + 1,
    loan: COMPRESSED_LOAN,
    card: COMPRESSED,
    compressed: { custodyMoves: true },
    quote: quoted(FLOOR, { standard: "cnft-core" }),
    does: SETTLES,
    says: ["loan-settled"],
  },
  {
    story: "a compressed Loan and no compressed table: a person told, and the Settle is still tried",
    at: DUE + 1,
    loan: COMPRESSED_LOAN,
    card: COMPRESSED,
    compressed: { custodyMoves: true },
    bot: { compressedLookupTable: false, pnftLookupTable: false },
    quote: quoted(FLOOR, { standard: "cnft-core" }),
    does: SETTLES,
    says: ["compressed-not-configured", "ALERT compressed-not-configured", "loan-settled"],
    alert: {
      event: "compressed-not-configured",
      says: "is a compressed Card and this Bot has no lookup table",
    },
  },
  {
    story:
      "a Card lost before the forfeiture time: a person told, nothing sent, looked at again in an hour in case it comes back",
    at: DUE + 1,
    loan: COMPRESSED_LOAN,
    card: null,
    compressed: { custodyMoves: false, lost: "lost" },
    does: ["read-card", "wait"],
    says: ["compressed-card-lost", "ALERT compressed-card-lost"],
    leaves: { nextAt: DUE + 1 + 3_600, lastReason: "compressed-card-lost" },
    alert: { event: "compressed-card-lost", every: DAY, says: "has left its Custody for good" },
  },
  {
    story: "a Card lost once the forfeiture time has passed: the Loan closed as lost, no Quote asked",
    at: SEND,
    tracking: LATE,
    loan: COMPRESSED_LOAN,
    card: COMPRESSED,
    compressed: { custodyMoves: false, lost: "lost" },
    does: ["read-card", "build-lost-close", "send-forfeit", "done"],
    says: ["loan-lost-close-sent", "ALERT forfeit-sent"],
    alert: { event: "forfeit-sent", says: "was closed as lost" },
  },
  {
    story:
      "a Card read as lost that is back in its Custody when its close is built: nothing sent, looked at again from the start",
    at: SEND,
    tracking: LATE,
    loan: COMPRESSED_LOAN,
    card: null,
    compressed: { custodyMoves: false, lost: "lost" },
    forfeitBuild: { kind: "card-not-lost" },
    does: ["read-card", "build-lost-close", "wait"],
    says: ["compressed-card-back"],
    leaves: { nextAt: SEND + SETTINGS.retryBaseSecs, lastReason: "compressed-card-back" },
  },
  {
    story: "a Card lost while cc_buyback is not as tested: still closed, as closing it calls no cc_buyback",
    at: SEND,
    tracking: LATE,
    loan: COMPRESSED_LOAN,
    card: null,
    compressed: { custodyMoves: false, lost: "lost" },
    bot: { ccBuyback: "not-as-tested" },
    does: ["read-card", "build-lost-close", "send-forfeit", "done"],
    says: ["loan-lost-close-sent", "ALERT forfeit-sent"],
  },
  {
    story: "a Card its Custody holds while cc_buyback is not as tested: nothing sent, not even a forfeiture",
    at: SEND,
    tracking: LATE,
    loan: COMPRESSED_LOAN,
    card: COMPRESSED,
    compressed: { custodyMoves: true },
    bot: { ccBuyback: "not-as-tested" },
    does: ["read-card", "hold"],
    says: ["cc-buyback-not-as-tested", "ALERT cc-buyback-changed"],
  },
  {
    story:
      "a Card frozen in its Custody past the forfeiture time: a person told, nothing sent, looked at in an hour",
    at: SEND,
    tracking: LATE,
    loan: COMPRESSED_LOAN,
    card: COMPRESSED,
    compressed: { custodyMoves: false, lost: "not-lost" },
    does: ["read-card", "wait"],
    says: ["compressed-card-frozen", "ALERT compressed-card-frozen"],
    leaves: { nextAt: SEND + 3_600, lastReason: "compressed-card-frozen" },
  },
  {
    story:
      "a Card read as lost that the DAS API cannot read when its close is built: nothing sent, looked at again from the start",
    at: SEND,
    tracking: LATE,
    loan: COMPRESSED_LOAN,
    card: null,
    compressed: { custodyMoves: false, lost: "lost" },
    forfeitBuild: { kind: "card-unreadable" },
    does: ["read-card", "build-lost-close", "wait"],
    says: ["compressed-card-unreadable"],
    leaves: { nextAt: SEND + SETTINGS.retryBaseSecs, lastReason: "compressed-card-unreadable" },
  },
  {
    story: "a Loan never drawn whose Card is lost: closed at once, as nothing was lent",
    at: T0,
    loan: UNDRAWN,
    card: null,
    compressed: { custodyMoves: false, lost: "lost" },
    does: ["read-card", "build-lost-close", "send-forfeit", "done"],
    says: ["loan-lost-close-sent", "ALERT forfeit-sent"],
    alert: { event: "forfeit-sent", says: "before it was drawn" },
  },
  ...(
    [
      ["its Custody holds", COMPRESSED, { custodyMoves: true }],
      ["is frozen in its Custody", COMPRESSED, { custodyMoves: false, lost: "not-lost" }],
      ["the DAS API cannot read", null, { custodyMoves: false, lost: "unread" }],
    ] as const
  ).map(
    ([what, card, compressed]): Story => ({
      story: `a Loan never drawn whose Card ${what}: nothing said or sent, looked at again in an hour`,
      at: T0,
      loan: UNDRAWN,
      card,
      compressed,
      does: ["read-card", "wait"],
      says: [],
      leaves: { nextAt: T0 + 3_600 },
    }),
  ),
  {
    story: "a Card the DAS API has no answer for: unreadable, as any other",
    at: DUE,
    loan: COMPRESSED_LOAN,
    card: null,
    compressed: { custodyMoves: false, lost: "unread" },
    does: ["read-card", "wait"],
    says: ["card-unreadable", "ALERT card-unreadable"],
  },
];

const STANDARDS: Story[] = [
  ...[DUE, SEND + 10].map(
    (at): Story => ({
      story: `a Loan of a Card standard the Bot does not know, at ${at === DUE ? "the Deadline" : "the forfeiture time"}: held, nothing read or sent`,
      at,
      tracking: LATE,
      loan: { standard: 9 },
      does: ["hold"],
      says: ["unsupported-standard", "ALERT unsupported-standard"],
      leaves: { nextAt: at + 3_600, lastReason: "unsupported-standard", attempts: 0 },
      log: { event: "unsupported-standard", level: "error", fields: { standard: 9 } },
      alert: { event: "unsupported-standard", lastReason: "unsupported-standard", says: "kind of Card (9)" },
    }),
  ),
  {
    story: "a pNFT Loan and no lookup table for them: a person told, and the Settle is still tried",
    at: DUE + 1,
    loan: PNFT_LOAN,
    card: PNFT,
    bot: { pnftLookupTable: false },
    quote: quoted(FLOOR, { standard: "pnft" }),
    does: SETTLES,
    says: ["pnft-not-configured", "ALERT pnft-not-configured", "loan-settled"],
    alert: { event: "pnft-not-configured", says: "is a programmable NFT and this Bot has no lookup table" },
  },
  {
    story: "a legacy Loan and no lookup table, valid Quote under the debt, forfeiture time passed: Forfeit",
    at: SEND,
    tracking: LATE,
    loan: LEGACY_LOAN,
    card: LEGACY,
    bot: { pnftLookupTable: false },
    quote: quoted(DEBT - 1n, { standard: "nft" }),
    does: FORFEITS,
    says: [
      "pnft-not-configured",
      "ALERT pnft-not-configured",
      "price-below-debt",
      "MESSAGE",
      "loan-forfeit-sent",
      "ALERT forfeit-sent",
    ],
    alert: { event: "pnft-not-configured", says: "is a legacy NFT and this Bot has no lookup table" },
  },
  {
    story: "a pNFT Loan while cc_buyback is not the tested program: held, not even a Forfeit",
    at: SEND + 10,
    tracking: LATE,
    loan: PNFT_LOAN,
    bot: { ccBuyback: "not-as-tested" },
    does: ["hold"],
    says: ["cc-buyback-not-as-tested", "ALERT cc-buyback-changed"],
    leaves: { nextAt: SEND + 10 + 3_600, lastReason: "cc-buyback-changed" },
    alert: { event: "cc-buyback-changed", says: "is a programmable NFT and the deployed cc_buyback is not" },
  },
  {
    story: "a legacy Loan while cc_buyback is not the tested program: held",
    at: DUE + 1,
    loan: LEGACY_LOAN,
    bot: { ccBuyback: "not-as-tested" },
    does: ["hold"],
    says: ["cc-buyback-not-as-tested", "ALERT cc-buyback-changed"],
    alert: { event: "cc-buyback-changed", says: "is a legacy NFT and the deployed cc_buyback is not" },
  },
  {
    story: "a Core Loan while cc_buyback is not the tested program: Settle, the hash is not about it",
    at: DUE,
    bot: { ccBuyback: "not-as-tested" },
    quote: AT_FLOOR,
    does: SETTLES,
    says: ["loan-settled"],
  },
  {
    story: "a pNFT Loan while cc_buyback is the tested program: Settle",
    at: DUE + 1,
    loan: PNFT_LOAN,
    card: PNFT,
    bot: { ccBuyback: "as-tested" },
    quote: quoted(FLOOR, { standard: "pnft" }),
    does: SETTLES,
    says: ["loan-settled"],
  },
];

const QUOTE_STANDARD: [string, Partial<Loan>, ExitCard, string | undefined, boolean][] = [
  ["a Core", {}, CORE, "core", false],
  ["a Core", {}, CORE, undefined, false],
  ["a Core", {}, CORE, "pnft", true],
  ["a pNFT", PNFT_LOAN, PNFT, "pnft", false],
  ["a pNFT", PNFT_LOAN, PNFT, "core", true],
  ["a pNFT", PNFT_LOAN, PNFT, undefined, true],
  ["a pNFT", PNFT_LOAN, PNFT, "nft", true],
  ["a legacy", LEGACY_LOAN, LEGACY, "nft", false],
  ["a legacy", LEGACY_LOAN, LEGACY, undefined, false],
  ["a legacy", LEGACY_LOAN, LEGACY, "pnft", true],
  ["a legacy", LEGACY_LOAN, LEGACY, "core", true],
];
const QUOTES_NAMING_A_STANDARD: Story[] = [
  ...QUOTE_STANDARD.map(
    ([name, loan, card, standard, told]): Story => ({
      story: `${name} Loan, covering Quote that says ${standard ?? "nothing of its kind"}: Settle${told ? ", a person told under its own alert" : ""}`,
      at: DUE + 1,
      loan,
      card,
      quote: quoted(FLOOR, { standard }),
      does: SETTLES,
      says: told
        ? ["quote-standard-unexpected", "ALERT quote-standard-unexpected", "loan-settled"]
        : ["loan-settled"],
    }),
  ),
  {
    story: "a pNFT Loan, valid Quote that says core and is under the debt, forfeiture time passed: Forfeit",
    at: SEND + 5,
    tracking: LATE,
    loan: PNFT_LOAN,
    card: PNFT,
    quote: quoted(1_000, { standard: "core" }),
    does: FORFEITS,
    says: [
      "quote-standard-unexpected",
      "ALERT quote-standard-unexpected",
      "price-below-debt",
      "MESSAGE",
      "loan-forfeit-sent",
      "ALERT forfeit-sent",
    ],
    alert: {
      event: "quote-standard-unexpected",
      says: 'says it is for "core" and the Loan\'s Card is "pnft"',
    },
  },
];

const UNVALIDATED: Story[] = [
  ...[...SIGNING_PROBLEMS, ...OTHER_PROBLEMS].map((problem): Story => {
    const signing = SIGNING_PROBLEMS.includes(problem);
    return {
      story: `a Quote under the debt that is ${problem}, forfeiture time passed: no answer, so no Forfeit`,
      at: SEND,
      tracking: LATE,
      quote: quoted(problem === "price-not-positive" ? 0 : DEBT - 1n, { problem }),
      does: [...ASKS, "wait"],
      says: [
        "quote-invalid",
        ...(signing ? ["ALERT quote-invalid"] : []),
        "MESSAGE",
        "forfeit-held-unknown-quote",
        "ALERT forfeit-held-unknown-quote",
      ],
      leaves: { lastReason: `quote-invalid:${problem}`, unknownSince: SEND },
      alert: { event: "forfeit-held-unknown-quote", lastReason: `quote-invalid:${problem}`, every: DAY },
    };
  }),
  ...SIGNING_PROBLEMS.map(
    (problem): Story => ({
      story: `a covering Quote that is ${problem}: alerted at once, and settled on, since cc_buyback checks it`,
      at: DUE,
      quote: quoted(50_000_000n, { problem }),
      does: SETTLES,
      says: ["quote-invalid", "ALERT quote-invalid", "loan-settled"],
      alert: { event: "quote-invalid", lastReason: `quote-invalid:${problem}`, says: `(${problem})` },
      log: { event: "quote-invalid", level: "warn", fields: { problem, price: "50000000" } },
    }),
  ),
  {
    story: "a covering Quote that is only expired: no alert, it says nothing of the signer; still settled on",
    at: DUE,
    quote: quoted(50_000_000n, { problem: "expired" }),
    does: SETTLES,
    says: ["quote-invalid", "loan-settled"],
  },
  {
    story: "a Quote priced at zero at the Deadline: no alert, no answer",
    at: DUE,
    quote: quoted(0, { problem: "price-not-positive" }),
    does: [...ASKS, "wait"],
    says: ["quote-invalid"],
    leaves: { lastReason: "quote-invalid:price-not-positive", unknownSince: DUE },
  },
  {
    story: "a Quote the Bot cannot validate, at exactly the debt after the Recovery Time: Settle",
    at: T0 + 3_100,
    quote: quoted(DEBT, { problem: "not-signed-by-the-policy-signer" }),
    does: SETTLES,
    says: ["quote-invalid", "ALERT quote-invalid", "loan-settled"],
  },
  {
    story: "a Quote the Bot cannot validate is never forfeited on, even with the operator's switch long past",
    at: SEND + 30 * DAY,
    tracking: { ...LATE, unknownSince: SEND },
    settings: SWITCH,
    quote: quoted(DEBT - 1n, { problem: "signature-invalid" }),
    does: [...ASKS, "wait"],
    says: [
      "quote-invalid",
      "ALERT quote-invalid",
      "MESSAGE",
      "forfeit-held-unknown-quote",
      "ALERT forfeit-held-unknown-quote",
    ],
  },
];

const FORFEITING: Story[] = [
  {
    story: "valid Quote under the debt before the Recovery Time: under the Floor, so wait",
    at: DUE,
    quote: UNDER_DEBT,
    does: [...ASKS, "wait"],
    says: ["price-below-floor"],
    leaves: { nextAt: DUE + 15 },
  },
  {
    story:
      "valid Quote under the debt at the forfeiture time itself: not yet, the cluster's clock may be behind",
    at: START,
    tracking: LATE,
    quote: UNDER_DEBT,
    does: [...ASKS, "wait"],
    says: ["price-below-debt", "MESSAGE"],
    leaves: { nextAt: SEND },
  },
  {
    story: "a second before the forfeiture time plus the slack: look again at that second",
    at: SEND - 1,
    tracking: LATE,
    quote: UNDER_DEBT,
    does: [...ASKS, "wait"],
    says: ["price-below-debt", "MESSAGE"],
    leaves: { nextAt: SEND },
  },
  {
    story:
      "Deadline passed, valid Quote one base unit under the debt, forfeiture time plus slack passed: Forfeit",
    at: SEND,
    tracking: LATE,
    quote: UNDER_DEBT,
    does: FORFEITS,
    says: ["price-below-debt", "MESSAGE", "loan-forfeit-sent", "ALERT forfeit-sent"],
    leaves: { lastReason: "price-below-debt", attempts: 0 },
    log: {
      event: "loan-forfeit-sent",
      level: "info",
      fields: { loan: LOAN, loanNumber: 2n, signature: "SIG", treasury: TREASURY_WALLET },
    },
    alert: {
      event: "forfeit-sent",
      signature: "SIG",
      says: "was forfeited to the Treasury (signature SIG).",
    },
  },
  {
    story: "a Loan of version 1 has no forfeiture time: never a Forfeit, and no message",
    at: START + 400 * DAY,
    tracking: LATE,
    loan: { version: 1 },
    quote: UNDER_DEBT,
    does: [...ASKS, "wait"],
    says: ["price-below-debt"],
  },
  {
    story: "the Forfeit is refused as ForfeitNotOpen: not yet, no alert, one more try a minute later",
    at: SEND,
    tracking: LATE,
    quote: UNDER_DEBT,
    forfeit: failed("ForfeitNotOpen"),
    does: [...ASKS, "build-forfeit", "send-forfeit", "wait"],
    says: ["price-below-debt", "MESSAGE", "forfeit-not-open-yet"],
    leaves: { nextAt: SEND + 60 },
  },
  {
    story: "the Config names no Treasury: a failed forfeiture, tried again an hour later",
    at: SEND,
    tracking: LATE,
    quote: UNDER_DEBT,
    forfeitBuild: { kind: "treasury-not-set" },
    does: [...ASKS, "build-forfeit", "wait"],
    says: ["price-below-debt", "MESSAGE", "forfeit-failed", "ALERT forfeit-failed"],
    leaves: { nextAt: SEND + 3_600 },
    log: {
      event: "forfeit-failed",
      level: "error",
      fields: { error: "the Config names no Treasury", programError: "TreasuryNotSet" },
    },
    alert: { event: "forfeit-failed", says: "failed: TreasuryNotSet. Nothing changed" },
  },
  {
    story:
      "the Forfeit fails with a program error: alerted, the Loan left alone, tried again no sooner than an hour",
    at: SEND,
    tracking: LATE,
    quote: UNDER_DEBT,
    forfeit: failed("CardFrozen"),
    does: [...ASKS, "build-forfeit", "send-forfeit", "wait"],
    says: ["price-below-debt", "MESSAGE", "forfeit-failed", "ALERT forfeit-failed"],
    leaves: { nextAt: SEND + 3_600, attempts: 0 },
    log: { event: "forfeit-failed", level: "error", fields: { programError: "CardFrozen", loanNumber: 2n } },
    alert: { event: "forfeit-failed", says: "failed: CardFrozen." },
  },
  {
    story: "the Forfeit fails with no program error: the alert carries the error itself",
    at: SEND,
    tracking: LATE,
    quote: UNDER_DEBT,
    forfeit: failed(undefined, "is not signed by the Bot: it was not sent"),
    does: [...ASKS, "build-forfeit", "send-forfeit", "wait"],
    says: ["price-below-debt", "MESSAGE", "forfeit-failed", "ALERT forfeit-failed"],
    alert: { event: "forfeit-failed", says: "failed: is not signed by the Bot: it was not sent." },
  },
  {
    story: "the Forfeit does not fit in one transaction: its own alert, tried again later",
    at: SEND,
    tracking: LATE,
    loan: PNFT_LOAN,
    card: PNFT,
    quote: quoted(DEBT - 1n, { standard: "pnft" }),
    forfeit: failed("transaction-too-large", "the transaction is 1290 bytes"),
    does: [...ASKS, "build-forfeit", "send-forfeit", "wait"],
    says: ["price-below-debt", "MESSAGE", "forfeit-failed", "ALERT transaction-too-large"],
    alert: {
      event: "transaction-too-large",
      says: "does not fit in one transaction (the transaction is 1290 bytes) and was not sent. It is tried again later.",
    },
  },
  {
    story: "a legacy Forfeit refused with LegacyCardFrozen: the frozen-Card alert, not a failed forfeiture",
    at: SEND,
    tracking: LATE,
    loan: LEGACY_LOAN,
    card: LEGACY,
    quote: quoted(DEBT - 1n, { standard: "nft" }),
    forfeit: failed("LegacyCardFrozen", "frozen"),
    does: [...ASKS, "build-forfeit", "send-forfeit", "hold"],
    says: ["price-below-debt", "MESSAGE", "forfeit-failed", "ALERT legacy-card-frozen"],
    leaves: { nextAt: SEND + 3_600, lastReason: "legacy-card-frozen" },
  },
  {
    story: "a Forfeit of a Card that cannot be moved: nothing sent, held for an hour",
    at: SEND,
    tracking: LATE,
    loan: PNFT_LOAN,
    card: { ...PNFT, namesRuleSet: false },
    quote: quoted(DEBT - 1n, { standard: "pnft" }),
    forfeitBuild: { guess: {}, kind: "cannot-be-moved", failures: ["no rule set: no"] },
    does: [...ASKS, "build-forfeit", "hold"],
    says: [
      "rule-set-unreadable",
      "price-below-debt",
      "MESSAGE",
      "ALERT rule-set-unreadable",
      "card-cannot-be-moved",
      "ALERT card-cannot-be-moved",
    ],
    leaves: { nextAt: SEND + 3_600, lastReason: "card-cannot-be-moved" },
  },
  {
    story: "a Forfeit with a guessed rule set that simulated cleanly: say so, and it is sent",
    at: SEND,
    tracking: LATE,
    loan: PNFT_LOAN,
    card: { ...PNFT, namesRuleSet: false },
    quote: quoted(DEBT - 1n, { standard: "pnft" }),
    forfeitBuild: { guess: { found: { ruleSet: null } }, kind: "ready" },
    does: FORFEITS,
    says: [
      "rule-set-unreadable",
      "price-below-debt",
      "MESSAGE",
      "ALERT rule-set-unreadable",
      "rule-set-found-by-simulation",
      "loan-forfeit-sent",
      "ALERT forfeit-sent",
    ],
    log: { event: "rule-set-found-by-simulation", fields: { ruleSet: null } },
  },
  {
    story: "the network could not be asked while the Forfeit was built: the Loan's job is retried",
    at: SEND,
    tracking: LATE,
    quote: UNDER_DEBT,
    forfeitBuild: { kind: "could-not-ask", cause: new Error("rpc down") },
    does: [...ASKS, "build-forfeit", "retry-job"],
    says: ["price-below-debt", "MESSAGE"],
  },
];

const HELD_WITHOUT_AN_ANSWER: Story[] = [
  ...QUOTE_FAILURES.map(
    ([cause]): Story => ({
      story: `${cause} past the forfeiture time is not Collector Crypt refusing to buy: no Forfeit, an alert a day`,
      at: SEND,
      tracking: LATE,
      quote: unanswered(cause),
      does: [...ASKS, "wait"],
      says: [
        "quote-unavailable",
        "MESSAGE",
        "forfeit-held-unknown-quote",
        "ALERT forfeit-held-unknown-quote",
      ],
      leaves: { unknownSince: SEND, lastReason: cause, nextAt: SEND + SETTINGS.graceRetrySecs },
      alert: {
        event: "forfeit-held-unknown-quote",
        lastReason: cause,
        every: DAY,
        says: `gave no clear answer about buying the Card back (${cause}). It is not forfeited`,
      },
      log: { event: "forfeit-held-unknown-quote", level: "warn", fields: { cause } },
    }),
  ),
  ...(["api-down", "rate-limited", "busy", "insufficient-float"] as const).flatMap((cause): Story[] => [
    {
      story: `the operator's switch is on, ${cause} for a second less than its time: held, look again at its time`,
      at: SEND + DAY - 1,
      tracking: { ...LATE, unknownSince: SEND, attempts: 4 },
      settings: SWITCH,
      quote: unanswered(cause),
      does: [...ASKS, "wait"],
      says: [
        "quote-unavailable",
        "MESSAGE",
        "forfeit-held-unknown-quote",
        "ALERT forfeit-held-unknown-quote",
      ],
      leaves: { nextAt: SEND + DAY, unknownSince: SEND },
    },
    {
      story: `the operator's switch is on, ${cause} without a break for its whole time: Forfeit`,
      at: SEND + DAY,
      tracking: { ...LATE, unknownSince: SEND, attempts: 4 },
      settings: SWITCH,
      quote: unanswered(cause),
      does: FORFEITS,
      says: ["quote-unavailable", "MESSAGE", "loan-forfeit-sent", "ALERT forfeit-sent"],
    },
  ]),
  ...(["card-invalid", "not-owner", "signer-mismatch", "rejected"] as const).map(
    (cause): Story => ({
      story: `${cause} needs a person: never a Forfeit, switch or no switch`,
      at: START + 30 * DAY,
      tracking: { ...LATE, unknownSince: SEND },
      settings: SWITCH,
      quote: unanswered(cause, 403),
      does: [...ASKS, "wait"],
      says: [
        "quote-unavailable",
        "MESSAGE",
        "forfeit-held-unknown-quote",
        "ALERT forfeit-held-unknown-quote",
      ],
    }),
  ),
  {
    story: "a pNFT Loan, no answer past the forfeiture time: held, as for a Core Card",
    at: SEND + 10,
    tracking: LATE,
    loan: PNFT_LOAN,
    card: PNFT,
    quote: unanswered("api-down"),
    does: [...ASKS, "wait"],
    says: ["quote-unavailable", "MESSAGE", "forfeit-held-unknown-quote", "ALERT forfeit-held-unknown-quote"],
  },
  {
    story: "a legacy Loan, rate-limited past the forfeiture time: held",
    at: SEND + 10,
    tracking: LATE,
    loan: LEGACY_LOAN,
    card: LEGACY,
    quote: unanswered("rate-limited", 429),
    does: [...ASKS, "wait"],
    says: ["quote-unavailable", "MESSAGE", "forfeit-held-unknown-quote", "ALERT forfeit-held-unknown-quote"],
  },
  {
    story: "the switch is off unless it is set: a year without an answer, no Forfeit",
    at: START + 365 * DAY,
    tracking: { ...LATE, unknownSince: SEND },
    quote: unanswered("api-down"),
    does: [...ASKS, "wait"],
    says: ["quote-unavailable", "MESSAGE", "forfeit-held-unknown-quote", "ALERT forfeit-held-unknown-quote"],
  },
  {
    story: "the first unanswered look with the switch on starts the count: no Forfeit yet",
    at: SEND + 7 * DAY,
    tracking: LATE,
    settings: SWITCH,
    quote: unanswered("insufficient-float"),
    does: [...ASKS, "wait"],
    says: ["quote-unavailable", "MESSAGE", "forfeit-held-unknown-quote", "ALERT forfeit-held-unknown-quote"],
    leaves: { unknownSince: SEND + 7 * DAY },
  },
  {
    story: "a covering Quote whose Settle fails breaks the run of unknown answers: the count starts again",
    at: SEND + DAY - 3_600,
    tracking: { ...LATE, unknownSince: SEND },
    settings: SWITCH,
    quote: AT_FLOOR,
    settle: failed("AllowanceExhausted"),
    does: [...ASKS, "build-settle", "send-settle", "wait"],
    says: [
      "settle-failed",
      "CHECK BALANCE",
      "ALERT settle-failed",
      "MESSAGE",
      "ALERT forfeit-held-covering-quote",
    ],
    leaves: { unknownSince: undefined },
  },
  {
    story: "a valid Quote under the Floor that covers the debt breaks the run too",
    at: RECOVERY - 100,
    tracking: { unknownSince: DUE },
    settings: SWITCH,
    quote: quoted(FLOOR - 1n),
    does: [...ASKS, "wait"],
    says: ["price-below-floor", "MESSAGE"],
    leaves: { unknownSince: undefined },
  },
];

const SETTLE_STATE: Story[] = [
  {
    story:
      "the record of sent Settles cannot be read, covering Quote: alerted, and the Settle is tried, as it is harmless",
    at: DUE,
    bot: { stateUnreadable: true },
    settleState: "unreadable",
    quote: AT_FLOOR,
    does: ["reread-settle-state", ...SETTLES],
    says: ["ALERT settle-state-unreadable", "loan-settled"],
    alert: { event: "settle-state-unreadable", says: "is pending cannot be read. The Loan is not forfeited" },
  },
  {
    story:
      "the record still cannot be read, Quote under the debt, forfeiture time passed: the Forfeit is held",
    at: SEND,
    tracking: LATE,
    bot: { stateUnreadable: true },
    settleState: "unreadable",
    quote: UNDER_DEBT,
    does: ["reread-settle-state", ...ASKS, "wait"],
    says: ["ALERT settle-state-unreadable", "price-below-debt", "MESSAGE", "forfeit-held-settle-state"],
    leaves: { lastReason: "settle-state-unreadable", attempts: 1 },
  },
  {
    story: "the record reads again, Quote under the debt, forfeiture time passed: Forfeit, without a restart",
    at: SEND + 100_000,
    tracking: LATE,
    bot: { stateUnreadable: true },
    settleState: "readable",
    quote: UNDER_DEBT,
    does: ["reread-settle-state", ...FORFEITS],
    says: ["price-below-debt", "MESSAGE", "loan-forfeit-sent", "ALERT forfeit-sent"],
  },
  {
    story: "the record cannot be read before the Deadline: wait for the Deadline first",
    at: DEADLINE - 100,
    bot: { stateUnreadable: true },
    does: ["wait"],
    says: [],
  },
];

const MESSAGE: Story[] = [
  {
    story:
      "unsettled, the Player's message still due, backoff past the notice time: look again at the notice time",
    at: NOTICE - 200,
    tracking: { attempts: 6 },
    bot: { messageDue: true },
    quote: UNDER_DEBT,
    does: [...ASKS, "wait"],
    says: ["price-below-floor"],
    leaves: { nextAt: NOTICE },
  },
  {
    story: "the same with no message due: the backoff alone",
    at: NOTICE - 200,
    tracking: { attempts: 6 },
    quote: UNDER_DEBT,
    does: [...ASKS, "wait"],
    says: ["price-below-floor"],
    leaves: { nextAt: NOTICE + 100 },
  },
  {
    story: "a second before the notice time: no message yet",
    at: NOTICE - 1,
    bot: { messageDue: true },
    quote: UNDER_DEBT,
    does: [...ASKS, "wait"],
    says: ["price-below-floor"],
  },
  {
    story: "the Deadline is 15 minutes past with the Loan unsettled: the Player's message",
    at: NOTICE,
    bot: { messageDue: true },
    quote: UNDER_DEBT,
    does: [...ASKS, "wait"],
    says: ["price-below-floor", "MESSAGE"],
  },
  {
    story: "the Settle goes through after the notice time: no message",
    at: NOTICE + 100,
    bot: { messageDue: true },
    quote: AT_FLOOR,
    does: SETTLES,
    says: ["loan-settled"],
  },
  {
    story: "a Loan of version 1 cannot be forfeited: no message",
    at: NOTICE,
    loan: { version: 1 },
    bot: { messageDue: true },
    quote: UNDER_DEBT,
    does: [...ASKS, "wait"],
    says: ["price-below-floor"],
  },
];

const TABLES: [string, Story[]][] = [
  ["waiting for the Deadline", WAITING],
  ["settling", SETTLING],
  ["answers that take time or cannot be checked", SLOW_ANSWERS],
  ["which clock a judgement is made against", WHICH_CLOCK],
  ["a Quote it could not get", NO_ANSWER],
  ["the end of the Buyback Window", WINDOW],
  ["a Settle already sent", PENDING],
  ["how a Settle attempt ended", SETTLE_ATTEMPTS],
  ["the Card", CARDS],
  ["Card standards and what the Bot was started with", STANDARDS],
  ["a compressed Card", COMPRESSED_CARDS],
  ["a Quote that names a standard", QUOTES_NAMING_A_STANDARD],
  ["a Quote the Bot cannot validate", UNVALIDATED],
  ["forfeiting", FORFEITING],
  ["no clear answer at the forfeiture time", HELD_WITHOUT_AN_ANSWER],
  ["the record of sent Settles", SETTLE_STATE],
  ["the Player's message", MESSAGE],
];

describe.each(TABLES)("the Settle Bot's decision: %s", (_name, stories) => {
  it.each(stories)("$story", (story) => {
    const { does, tell, tracking } = look(story);
    expect(does).toEqual(story.does);
    expect(said(tell)).toEqual(story.says);
    if (story.leaves) expect(tracking).toMatchObject(story.leaves);
    if (story.log) {
      const { event, level, fields } = story.log;
      const logged = tell.find((item) => item.kind === "log" && item.event === event);
      expect(logged, `no ${event} log line`).toBeDefined();
      if (level) expect(logged).toMatchObject({ level });
      if (fields) expect(logged).toMatchObject({ fields });
    }
    if (story.alert) {
      const { every, says, ...fields } = story.alert;
      const raised = tell.find((item) => item.kind === "alert" && item.alert.event === fields.event);
      if (raised?.kind !== "alert") throw new Error(`no ${fields.event} alert`);
      expect(raised.alert).toMatchObject(fields);
      expect(raised.every).toBe(every);
      if (says) expect(raised.alert.text).toContain(says);
    }
    expect(tell).toMatchSnapshot();
  });
});

describe("the Settle Bot's decision: every story is one row", () => {
  const stories = TABLES.flatMap(([, rows]) => rows.map((row) => row.story));

  it("has no two rows that tell the same story", () => {
    expect(stories.filter((story, i) => stories.indexOf(story) !== i)).toEqual([]);
  });

  it("names every alert the decision can raise", () => {
    const raised = new Set<AlertEvent>();
    for (const [, rows] of TABLES) {
      for (const story of rows) {
        for (const item of look(story).tell) {
          if (item.kind === "alert") raised.add(item.alert.event);
          if (item.kind === "send-player-message") raised.add(item.unresolved.event);
        }
      }
    }
    expect([...raised].sort()).toEqual([
      "card-cannot-be-moved",
      "card-unreadable",
      "cc-buyback-changed",
      "compressed-card-frozen",
      "compressed-card-lost",
      "compressed-not-configured",
      "email-send-unresolved",
      "forfeit-failed",
      "forfeit-held-covering-quote",
      "forfeit-held-unknown-quote",
      "forfeit-sent",
      "legacy-card-frozen",
      "pnft-not-configured",
      "quote-invalid",
      "quote-standard-unexpected",
      "rule-set-unreadable",
      "settle-failed",
      "settle-not-confirmed",
      "settle-state-unreadable",
      "transaction-too-large",
      "unsettled-at-window-end",
      "unsupported-standard",
    ]);
  });
});

describe("the Settle Bot's decision, look after look", () => {
  /** Looks at the Loan each time its next look comes due, until `until`. */
  function looks(told: Story | ((at: number) => Story), until: number, from?: number) {
    const storyAt = typeof told === "function" ? told : () => told;
    let at = from ?? storyAt(0).at;
    let tracking: LoanTracking | undefined;
    const seen: ReturnType<typeof look>[] = [];
    while (at <= until) {
      const result = look(storyAt(at), at, tracking);
      seen.push(result);
      tracking = result.tracking;
      at = Math.max(tracking.nextAt, at + 1);
    }
    return seen;
  }
  const asked = (seen: ReturnType<typeof look>[]) =>
    seen.filter((result) => result.does.includes("request-quote")).length;

  it("does not hammer Collector Crypt: an hour of an API that is down costs a few dozen requests", () => {
    const seen = looks(
      {
        story: "",
        at: T0 + 2,
        loan: { deadline: BigInt(T0) },
        quote: unanswered("api-down", 0),
        does: [],
        says: [],
      },
      T0 + 3_700,
    );
    expect(asked(seen)).toBeGreaterThanOrEqual(5);
    expect(asked(seen)).toBeLessThanOrEqual(25);
  });

  it("after the window's end goes on asking a few times a day", () => {
    const seen = looks(
      {
        story: "",
        at: WINDOW_END,
        settings: { graceRetrySecs: 3_600 },
        quote: unanswered("insufficient-float"),
        does: [],
        says: [],
      },
      WINDOW_END + DAY,
    );
    expect(asked(seen)).toBeGreaterThanOrEqual(20);
    expect(asked(seen)).toBeLessThanOrEqual(26);
    expect(seen.flatMap((result) => said(result.tell)).filter((s) => s.startsWith("ALERT"))).toEqual([
      "ALERT unsettled-at-window-end",
    ]);
  });

  it("ten days without an answer past the forfeiture time: no Forfeit, and at most five requests a day", () => {
    const seen = looks(
      { story: "", at: SEND, tracking: LATE, quote: unanswered("api-down"), does: [], says: [] },
      SEND + 10 * DAY,
    );
    expect(seen.some((result) => result.does.includes("send-forfeit"))).toBe(false);
    expect(asked(seen)).toBeGreaterThan(10);
    expect(asked(seen)).toBeLessThanOrEqual(10 * 5);
  });

  it("a Forfeit that keeps failing is tried at most once an hour", () => {
    const seen = looks(
      {
        story: "",
        at: SEND,
        tracking: LATE,
        quote: UNDER_DEBT,
        forfeit: failed("CardFrozen"),
        does: [],
        says: [],
      },
      START + DAY,
    );
    expect(seen.filter((result) => result.does.includes("send-forfeit")).length).toBeLessThanOrEqual(26);
  });

  const row = { story: "", at: 0, does: [], says: [] };
  const forfeitedAt = (seen: ReturnType<typeof look>[], from: number) => {
    let at = from;
    for (const result of seen) {
      if (result.does.includes("send-forfeit")) return at;
      at = Math.max(result.tracking.nextAt, at + 1);
    }
    return undefined;
  };

  it("with the switch on, a week of covering Quotes whose Settle fails, then no answer: the Forfeit comes a full switch time after the first unknown answer", () => {
    const change = SEND + 7 * DAY;
    const seen = looks(
      (at): Story =>
        at < change
          ? { ...row, settings: SWITCH, quote: AT_FLOOR, settle: failed("AllowanceExhausted") }
          : { ...row, settings: SWITCH, quote: unanswered("insufficient-float") },
      change + 2 * DAY,
      DUE,
    );
    const firstUnknown = seen.find((result) => result.tracking.unknownSince !== undefined)?.tracking
      .unknownSince;
    expect(firstUnknown).toBeGreaterThanOrEqual(change);
    expect(forfeitedAt(seen, DUE)).toBe((firstUnknown as number) + DAY);
  }, 120_000);

  it("with the switch on, a covering Quote in the middle of a run of unknown answers starts the count again", () => {
    const grace = SETTINGS.graceRetrySecs;
    const seen = looks(
      (at): Story =>
        at >= SEND + grace && at < SEND + 2 * grace
          ? { ...row, settings: SWITCH, quote: AT_FLOOR, settle: failed("AllowanceExhausted") }
          : { ...row, settings: SWITCH, quote: unanswered("api-down") },
      SEND + 3 * DAY,
      SEND,
    );
    expect(forfeitedAt(seen, SEND)).toBe(SEND + 2 * grace + DAY);
  }, 120_000);

  it("a frozen legacy Card is looked at again an hour later, and settled once it is thawed", () => {
    const seen = looks(
      (at): Story => ({
        ...row,
        loan: LEGACY_LOAN,
        card: LEGACY,
        quote: quoted(FLOOR, { standard: "nft" }),
        settle: at === DUE ? failed("LegacyCardFrozen", "frozen") : SENT,
      }),
      DUE + 3_600,
      DUE,
    );
    expect(seen.map((result) => result.does.at(-1))).toEqual(["hold", "done"]);
  });
});
