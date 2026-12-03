import type { Address } from "@solana/kit";
import { type BorrowPorts, browserPorts } from "./borrowSession/ports";
import {
  BorrowStop,
  checkBeforeDeposit,
  drawFor,
  type Preflight,
  placeAfter,
  type RunHooks,
} from "./borrowSession/run";
import type { LimitsRead } from "./chain";
import type { askPreflight } from "./draw";
import type { DrawCheckDeps } from "./drawCheck";
import { describeError, type Reveal } from "./flow";
import { openBorrowedSeat as openSeat } from "./followUps/newSplit";
import type { AfterResult, SeatOpen } from "./followUps/port";
import type { CardStandard } from "./loans";
import type { PerpChoiceTerms } from "./perpOpen";
import type { placePhoenixTrade } from "./phoenixTrade";
import type { StoredBet } from "./predict/store";
import type { BetPick, ConfirmBet, RunDeps } from "./predictRun";
import { isStopped, type QuoteClock } from "./quoteWait";
import type { TicketChoice } from "./ticketChoice";
import type { SimulatedTrade } from "./trade";
import type { CardInfo } from "./useYours";
import type { FailedWords, WaitProgress } from "./wait";
import type { AppWallet } from "./wallet/types";

export type BorrowOutcome =
  | { ok: true; trade?: SimulatedTrade; bet?: StoredBet; betFailed?: undefined; seat?: string }
  | {
      ok: true;
      betFailed: string;
      retry?: { loanNumber: bigint; pick: BetPick; title: string };
      retrySeat?: SeatOpen;
      words?: FailedWords;
      retryTrade?: { loanNumber: bigint; choice: PerpChoiceTerms };
    }
  | {
      ok: false;
      deposited: boolean;
      message: string;
      cannotBorrow?: boolean;
      unconfirmed?: boolean;
      cancelled?: boolean;
      stopped?: boolean;
      freshPriceAt?: number;
      termsChanged?: boolean;
      seatGone?: boolean;
    };

export function settleFailedBet(input: {
  placed: { message: string };
  left: boolean;
  save: (bet: StoredBet) => void;
  ref: { card: string; loanNumber: bigint };
  owner: string;
  retry: { loanNumber: bigint; pick: BetPick; title: string };
}): BorrowOutcome {
  if (input.left) {
    return { ok: false, deposited: true, message: "The borrow was stopped.", stopped: true };
  }
  input.save({
    kind: "failed",
    ...input.ref,
    owner: input.owner,
    message: input.placed.message,
  } as StoredBet);
  return { ok: true, betFailed: input.placed.message, retry: input.retry };
}

export function canContinueAfter(outcome: BorrowOutcome): boolean {
  return continueAfter(outcome) === "run-again";
}

export function continueAfter(outcome: BorrowOutcome): "run-again" | "new-terms" | undefined {
  if (
    outcome.ok ||
    !outcome.deposited ||
    outcome.cannotBorrow ||
    outcome.cancelled ||
    outcome.stopped ||
    outcome.seatGone
  )
    return undefined;
  return outcome.termsChanged ? "new-terms" : "run-again";
}

export { BORROWING_UNAVAILABLE, SEAT_NOT_TAKEN } from "./borrowSession/run";
export { OPEN_UNCONFIRMED, SPLIT_NOT_OPENED } from "./followUps/newSplit";
export type { OpenAttempt, SeatOpen } from "./followUps/port";

export const SEAT_UNCONFIRMED =
  "We could not confirm your borrow and seat. They may have gone through: your Card checks with Solana and shows what happened.";

export const BUNDLE_UNCONFIRMED =
  "We could not confirm your borrow and bet. They may have gone through: your Card checks with Solana and shows what happened.";

export const OPEN_BORROW_UNCONFIRMED =
  "We could not confirm your borrow. If it went through, the money is in your wallet: your Card checks with Solana, and the split screen takes the seat from your wallet.";

const fromAfter = (out: AfterResult<"newSplit">): BorrowOutcome =>
  out.ok
    ? { ok: true, seat: out.placed.split }
    : { ok: true, betFailed: out.message, words: out.words, retrySeat: out.again };

export async function openBorrowedSeat(input: Parameters<typeof openSeat>[0]): Promise<BorrowOutcome> {
  return fromAfter(await openSeat(input));
}

export async function preflight(input: {
  player: string;
  limits: LimitsRead;
  reveal: Reveal;
  choice: TicketChoice;
  now?: bigint;
  loadDeps?: (card: Address, standard: CardStandard) => Promise<DrawCheckDeps>;
  ask?: typeof askPreflight;
  fetchWindowEnd?: (card: string) => Promise<Date | undefined>;
  readCard?: (card: Address) => Promise<CardInfo>;
}): Promise<Preflight> {
  return checkBeforeDeposit(portsFor(input), {
    ...input,
    now: input.now ?? BigInt(Math.floor(Date.now() / 1000)),
  });
}

type Injected = {
  loadDeps?: (card: Address, standard: CardStandard) => Promise<DrawCheckDeps>;
  ask?: typeof askPreflight;
  fetchWindowEnd?: (card: string) => Promise<Date | undefined>;
  readCard?: (card: Address) => Promise<CardInfo>;
  betDeps?: RunDeps;
  clock?: QuoteClock;
  phoenixState?: (wallet: string) => Promise<unknown>;
  placePhoenix?: (order: Parameters<typeof placePhoenixTrade>[0]) => ReturnType<typeof placePhoenixTrade>;
};

function portsFor(input: Injected): BorrowPorts {
  const ports = browserPorts({
    ...(input.clock ? { clock: input.clock } : {}),
    externals: {
      perps: {
        ...(input.phoenixState ? { phoenixState: input.phoenixState } : {}),
        ...(input.placePhoenix ? { place: input.placePhoenix } : {}),
      },
      predict: input.betDeps,
    },
  });
  return {
    ...ports,
    card: {
      ...ports.card,
      ...(input.readCard
        ? { read: (card: Address) => (input.readCard as (c: Address) => Promise<CardInfo>)(card) }
        : {}),
      ...(input.fetchWindowEnd ? { windowEnd: input.fetchWindowEnd } : {}),
    },
    attestor: { ...ports.attestor, ...(input.ask ? { preflight: input.ask } : {}) },
    drawCheck: { ...ports.drawCheck, ...(input.loadDeps ? { load: input.loadDeps } : {}) },
    chain: {
      ...ports.chain,
      settle: async () => {
        throw new BorrowStop("unconfirmed", "");
      },
    },
  };
}

const UNCONFIRMED: Partial<Record<TicketChoice["kind"], string>> = {
  pm: BUNDLE_UNCONFIRMED,
  seat: SEAT_UNCONFIRMED,
  newSplit: OPEN_BORROW_UNCONFIRMED,
};

export async function runBorrow(
  input: {
    wallet: AppWallet;
    limits: LimitsRead;
    reveal: Reveal;
    resume: boolean;
    choice: TicketChoice;
    onProgress: (progress: WaitProgress) => void;
    confirmBet?: ConfirmBet;
    signal?: AbortSignal;
    left?: () => boolean;
  } & Injected,
): Promise<BorrowOutcome> {
  const { wallet, limits, reveal, choice } = input;
  const ports = portsFor(input);
  const signal = input.signal ?? new AbortController().signal;
  let deposited = input.resume;
  const hooks: RunHooks = {
    wallet,
    signal,
    current: () => !(input.left?.() ?? false),
    progress: input.onProgress,
    confirm: input.confirmBet ?? (async () => false),
    deposited: () => {
      deposited = true;
    },
    unconfirmed: () => {},
  };
  try {
    const landed = await drawFor(ports, reveal, { choice, limits }, input.resume, hooks);
    const after = await placeAfter(ports, reveal, landed, hooks);
    if (after.ok) {
      const { split, trade, bet } = after.placed;
      return split
        ? { ok: true, seat: split }
        : { ok: true, ...(trade ? { trade } : {}), ...(bet ? { bet } : {}) };
    }
    const { loanNumber } = landed.ref;
    const now = landed.choice;
    if (now.kind === "predict") {
      if (!hooks.current())
        return { ok: false, deposited: true, message: "The borrow was stopped.", stopped: true };
      return { ok: true, betFailed: after.message, retry: { loanNumber, pick: now.pick, title: now.title } };
    }
    if (now.kind === "perps") {
      const { principal, market, side, leverage } = now;
      return {
        ok: true,
        betFailed: after.message,
        ...(after.again ? { retryTrade: { loanNumber, choice: { principal, market, side, leverage } } } : {}),
      };
    }
    return { ok: true, betFailed: after.message, words: after.words, retrySeat: after.again as SeatOpen };
  } catch (e) {
    if (e instanceof BorrowStop) {
      const base = { ok: false as const, deposited, message: e.message };
      switch (e.why) {
        case "unconfirmed":
          return {
            ...base,
            deposited: true,
            unconfirmed: true,
            message: UNCONFIRMED[choice.kind] ?? "",
            ...(choice.kind === "pm" ? { cannotBorrow: true } : {}),
          };
        case "cancelled":
          return { ...base, cancelled: true };
        case "cannot-borrow":
          return { ...base, cannotBorrow: true };
        case "new-terms":
          return { ...base, termsChanged: true };
        case "seat-gone":
          return { ...base, seatGone: true };
        case "price-spent":
          return { ...base, freshPriceAt: e.freshPriceAt };
        default:
          return base;
      }
    }
    if (isStopped(e) && signal.aborted) {
      return { ok: false, deposited, message: "The borrow was stopped.", stopped: true };
    }
    return { ok: false, deposited, message: describeError(e) };
  }
}
