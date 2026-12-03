import { drawDeadline, drawFee } from "@kasor/sdk";
import { type Address, address, type Signature } from "@solana/kit";
import type { TicketChoice } from "@/components/TradeTicket";
import { cannotBorrowReason, plainAttestMessage, SEAT_GONE, TERMS_CHANGED } from "./attestMessages";
import { drawLimit, PERPS_MIN_COLLATERAL } from "./borrow";
import { fetchBuyback } from "./cardData";
import {
  definitelyNotLanded,
  fromBase64,
  type LimitsRead,
  NotSent,
  rpc,
  sendAndConfirm,
  transactionSignature,
} from "./chain";
import { NETWORK } from "./config";
import {
  askPreflight,
  requestAttestedDraw,
  requestCustodyQuote,
  sendDraw,
  signAndSendDraw,
  signDraw,
} from "./draw";
import { checkDrawTransaction, DRAW_TERMS_VERSION, type DrawCheckDeps, loadDrawCheckDeps } from "./drawCheck";
import { readEmail } from "./emailField";
import { describeError, type Reveal } from "./flow";
import { type CardStandard, fetchLoanForCard } from "./loans";
import { loadMarketTable } from "./lookupTable";
import { formatUsdc } from "./money";
import { prepareOpenSplit } from "./packSplit/client";
import type { SeatTarget } from "./packSplit/types";
import { formatPrice } from "./packSplit/view";
import { openPerpTrade, type PerpChoiceTerms } from "./perpOpen";
import { fetchPhoenixTraderState, phoenixTradeDeps } from "./phoenixDeps";
import { phoenixRefusal, placePhoenixTrade } from "./phoenixTrade";
import type { SwapAsk } from "./pm/bundle";
import type { StoredBet } from "./predict/store";
import {
  type BetPick,
  type ConfirmBet,
  checkBetBeforeLoan,
  type RunDeps,
  runBet,
  saveBet,
} from "./predictRun";
import {
  DEPOSIT_ALLOWANCE_SECS,
  freshQuoteAt,
  freshQuoteReadyAt,
  isStopped,
  keptCustodyQuoteExpiry,
  QUOTE_READY_SECS,
  type QuoteClock,
  realClock,
} from "./quoteWait";
import { saveLoanReceipt } from "./receipts";
import { fetchMarketPrice, type SimulatedTrade } from "./trade";
import { deposit } from "./txs";
import { type CardInfo, fetchCardInfo } from "./useYours";
import type { FailedWords, WaitProgress, WaitStep } from "./wait";
import type { AppWallet } from "./wallet/types";

export type BorrowOutcome =
  /** The Loan paid out: the trade it opened, or the bet it placed. */
  | { ok: true; trade?: SimulatedTrade; bet?: StoredBet; betFailed?: undefined; seat?: string }
  /** The Loan paid out but the bet was not placed: `retry` is what placing it again needs. */
  | {
      ok: true;
      betFailed: string;
      retry?: { loanNumber: bigint; pick: BetPick; title: string };
      /** Ticket 77: the new split the Loan was for, to open again from the wallet. */
      retrySeat?: SeatOpen;
      /** Said on the wait in place of its own sentence: the swap may have landed. */
      words?: FailedWords;
      /** A Phoenix order that was refused: what placing it again needs. */
      retryTrade?: { loanNumber: bigint; choice: PerpChoiceTerms };
    }
  /**
   * `deposited`: the Card is now in its Custody (or was), so the Player can continue or take it back. `cancelled`: the Player
   * was shown a bet's new terms before the Loan and said no, so nothing was borrowed. `stopped`: the Player pressed Back
   * while the run waited for a fresh price. `freshPriceAt`: Collector Crypt's price offer ran out, and a fresh one is ready
   * then (ms). `termsChanged`: the Deadline or the fee moved since the ticket showed them.
   */
  | {
      ok: false;
      deposited: boolean;
      message: string;
      cannotBorrow?: boolean;
      /** A borrow and bet was sent and its answer lost: it may have landed, and the Card's screen reads the chain to find out. */
      unconfirmed?: boolean;
      cancelled?: boolean;
      stopped?: boolean;
      freshPriceAt?: number;
      termsChanged?: boolean;
      /** The Pack Split seat was refused (taken, gone, repriced): nothing was borrowed and the same seat cannot be run again. */
      seatGone?: boolean;
    };

/**
 * What a bet that was not placed leaves behind. When the Player left the wait it is not a failure: nothing is stored, and the run
 * reports a stop (the Loan has paid out, the Card is deposited). Otherwise the failure is stored in the Player's words and the bet
 * can be tried again.
 */
export function settleFailedBet(input: {
  placed: { message: string };
  /** The Player pressed Back on the wait (closing the screen is not leaving: that run's failure is still the Player's to see). */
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

/**
 * Whether a borrow that stopped can be run again from where it is: the Card is in its Custody and nothing said it cannot be
 * borrowed against (a read that failed, a busy network). A refusal is not continued: the Card's screen offers taking it back.
 */
export function canContinueAfter(outcome: BorrowOutcome): boolean {
  return continueAfter(outcome) === "run-again";
}

/**
 * What Continue does after a borrow that stopped with the Card in its Custody: run it again with the terms already shown, or,
 * when those terms moved, show the ticket again on terms read afresh. Undefined when there is no Continue.
 */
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

/** A seat's Draw that did not land (ticket 77): nothing was borrowed, and the seat was most likely taken meanwhile. */
export const SEAT_NOT_TAKEN =
  "The seat was not taken, so nothing was borrowed: someone may have taken it first. Go back and pick another.";

/** A seat's Draw whose answer was lost: it may have landed, and the Card's screen reads the chain to find out. */
export const SEAT_UNCONFIRMED =
  "We could not confirm your borrow and seat. They may have gone through: your Card checks with Solana and shows what happened.";

/** The Loan paid out to the wallet and the new split it was for was not opened (ticket 77). */
export const SPLIT_NOT_OPENED = "The split was not opened. What you borrowed is in your wallet.";

/** A borrow and bet that was sent but not confirmed: it may have landed, and the Card's screen finds out from Solana. */
export const BUNDLE_UNCONFIRMED =
  "We could not confirm your borrow and bet. They may have gone through: your Card checks with Solana and shows what happened.";

type NewSeat = Extract<SeatTarget, { machine: string }>;

/**
 * An open that was sent and whose answer was lost: its own signature (two Players can prepare the same split address, so only
 * the signature says whose open landed), the split it makes, and the block height after which it cannot land.
 */
export type OpenAttempt = { split: string; signature: string; lastValidBlockHeight: bigint };

/**
 * A new split for the Loan's money: `maxPrice` is the most the wallet is asked for without the Player seeing it (first the
 * Loan's principal, then a dearer price the Player was shown), `attempt` an open to settle before another is offered.
 */
export type SeatOpen = NewSeat & { maxPrice: bigint; attempt?: OpenAttempt };

/** An open whose answer was lost (ticket 77): it may have landed, and opening again checks Solana before it pays. */
export const OPEN_UNCONFIRMED =
  "Open the split again: it checks with Solana first and never pays twice. What you borrowed is in your wallet or in the split.";

/** The new split's Draw whose answer was lost: the Loan may be open, its money in the wallet. */
export const OPEN_BORROW_UNCONFIRMED =
  "We could not confirm your borrow. If it went through, the money is in your wallet: your Card checks with Solana, and the split screen takes the seat from your wallet.";

type SignatureStatus = { err: unknown; confirmed: boolean } | undefined;

async function readStatus(signature: string): Promise<SignatureStatus> {
  // from the history too: an open that landed may have left the RPC's recent cache by the time the Player tries again
  const [s] = (
    await rpc.getSignatureStatuses([signature as Signature], { searchTransactionHistory: true }).send()
  ).value;
  if (!s) return undefined;
  return {
    err: s.err,
    confirmed: s.confirmationStatus === "confirmed" || s.confirmationStatus === "finalized",
  };
}

/**
 * Ticket 77, a Loan for a new split: the Loan has paid out to the Player's wallet, and the wallet opens the split holding the
 * answer (the second approval). The Loan stays whatever happens. The wallet is never asked for more than `maxPrice`. An
 * earlier open whose answer was lost is settled by its signature, from the transaction history, first: confirmed, it is the
 * split; confirmed failed, or unseen past its last block (asked twice, so one landing at the edge is seen), a fresh open is
 * safe; otherwise nothing is opened yet.
 */
export async function openBorrowedSeat(input: {
  wallet: AppWallet;
  open: SeatOpen;
  onProgress: (progress: WaitProgress) => void;
  deps?: {
    prepare?: typeof prepareOpenSplit;
    send?: (signed: Uint8Array, lastValidBlockHeight: bigint) => Promise<string>;
    status?: (signature: string) => Promise<SignatureStatus>;
    height?: () => Promise<bigint>;
  };
}): Promise<BorrowOutcome> {
  const { wallet, open } = input;
  const prepare = input.deps?.prepare ?? prepareOpenSplit;
  const send = input.deps?.send ?? sendAndConfirm;
  const status = input.deps?.status ?? readStatus;
  const height = input.deps?.height ?? (() => rpc.getBlockHeight({ commitment: "confirmed" }).send());
  const seat = { machine: open.machine, question: open.question, answer: open.answer };
  const again = (words: FailedWords, retry: Partial<SeatOpen> = {}): BorrowOutcome => ({
    ok: true,
    betFailed: words.hint,
    words,
    retrySeat: { ...seat, maxPrice: open.maxPrice, ...retry },
  });
  const failed = (e: unknown) =>
    again({ line: "The split was not opened", hint: `${describeError(e)} ${SPLIT_NOT_OPENED}` });
  const unsure = (attempt: OpenAttempt) =>
    again({ line: "We could not confirm the split opened", hint: OPEN_UNCONFIRMED }, { attempt });
  if (open.attempt) {
    const { attempt } = open;
    try {
      let seen = await status(attempt.signature);
      if (!seen && (await height()) > attempt.lastValidBlockHeight) seen = await status(attempt.signature);
      else if (!seen) return unsure(attempt);
      // only a confirmed answer is final: a failure seen at processed may be a fork that is dropped
      if (seen && !seen.confirmed) return unsure(attempt);
      if (seen && !seen.err) return { ok: true, seat: attempt.split };
    } catch {
      return unsure(attempt);
    }
  }
  let prepared: Awaited<ReturnType<typeof prepareOpenSplit>>;
  try {
    prepared = await prepare(wallet, seat);
  } catch (e) {
    return failed(e);
  }
  if (prepared.price > open.maxPrice) {
    const words = {
      line: "The seat's price went up",
      hint: `This seat now costs ${formatPrice(prepared.price)}, not ${formatPrice(open.maxPrice)}. ${SPLIT_NOT_OPENED} Open the split again to pay ${formatPrice(prepared.price)}.`,
    };
    return { ok: true, betFailed: words.hint, words, retrySeat: { ...seat, maxPrice: prepared.price } };
  }
  input.onProgress({ step: "place", approving: true });
  let signed: Uint8Array;
  try {
    signed = await wallet.signTransaction(fromBase64(prepared.transaction));
  } catch (e) {
    return failed(e);
  }
  try {
    await send(signed, prepared.lastValidBlockHeight);
    return { ok: true, seat: prepared.split };
  } catch (e) {
    if (e instanceof NotSent || definitelyNotLanded(e)) return failed(e);
    return unsure({
      split: prepared.split,
      signature: transactionSignature(signed),
      lastValidBlockHeight: prepared.lastValidBlockHeight,
    });
  }
}

/** How many times a run asks Collector Crypt for the Custody's Quote before it goes on with the last one. */
const QUOTE_ASKS = 4;

/** The window end of a Card whose Reveal does not carry one, from Collector Crypt's own availability answer. */
async function defaultWindowEnd(card: string): Promise<Date | undefined> {
  try {
    const found = await fetchBuyback(card);
    return found?.available ? found.expiresAt : undefined;
  } catch {
    return undefined;
  }
}

/** Shown when the server cannot be asked or does not clearly say the borrow can go ahead. */
export const BORROWING_UNAVAILABLE =
  "Borrowing is not available right now. Try again in a moment. Keep and Sell still work.";

type Preflight =
  | { ok: true; deps: DrawCheckDeps; windowEnd: bigint; standard: CardStandard; ruleSet: Address | null }
  | { ok: false; message: string; cannotBorrow?: boolean };

/**
 * What can be known before the Deposit: the amount is inside what the Card allows, the Deadline shown is still
 * available, the email (if any) is shaped like one, and the chain's own Config and lookup table can be read for the
 * check of the Draw that comes back.
 */
export async function preflight(input: {
  player: string;
  limits: LimitsRead;
  reveal: Reveal;
  choice: TicketChoice;
  now?: bigint;
  loadDeps?: (card: Address, standard: CardStandard) => Promise<DrawCheckDeps>;
  ask?: typeof askPreflight;
  /** The end of the Card's Buyback Window, fetched when the Reveal in hand does not carry it. */
  fetchWindowEnd?: (card: string) => Promise<Date | undefined>;
  /** What the Card is on chain: its standard decides the Deposit, the Draw check and the exits. */
  readCard?: (card: Address) => Promise<CardInfo>;
  /** Mainnet perps: the Player's trader state on Phoenix, where the trade is placed. */
  phoenixState?: (wallet: string) => Promise<unknown>;
}): Promise<Preflight> {
  const { limits, reveal, choice } = input;
  const { range } = drawLimit(reveal.buyback, limits.limits);
  if (!range || choice.principal < range.min || choice.principal > range.max) {
    return { ok: false, message: "That amount is not one this Card allows. Go back and choose another." };
  }
  if ("side" in choice && choice.principal < PERPS_MIN_COLLATERAL) {
    return {
      ok: false,
      message: `A trade needs at least ${formatUsdc(PERPS_MIN_COLLATERAL)}. Choose a larger amount.`,
    };
  }
  if (choice.email !== undefined && readEmail(choice.email).kind !== "ok") {
    return { ok: false, message: "That email address does not look right. Fix it or leave it out." };
  }
  // On mainnet the trade is a real Phoenix order in the Player's main account: a position they already hold in the market
  // would net with the Loan's, so the Loan is refused here, before anything is signed.
  if (NETWORK === "mainnet" && "side" in choice) {
    let refusal: string | undefined;
    try {
      refusal = phoenixRefusal(
        await (input.phoenixState ?? fetchPhoenixTraderState)(input.player),
        choice.market,
      );
    } catch {
      return {
        ok: false,
        message: "We could not reach Phoenix, where the trade is placed. Try again in a moment.",
      };
    }
    if (refusal) return { ok: false, message: refusal };
  }
  // What the Card is decides how it is deposited: a Card of a kind the program cannot hold, or a pNFT under a rule set it does
  // not accept, stops here, before anything is signed.
  let card: CardInfo;
  try {
    card = await (input.readCard ?? ((c) => fetchCardInfo(c, address(input.player))))(
      address(reveal.card.address),
    );
  } catch {
    return {
      ok: false,
      message: "We could not read this Card from the Solana network. Try again in a moment.",
    };
  }
  if (card.standard === "unsupported" || !card.borrowable) {
    return {
      ok: false,
      message: "This Card cannot be borrowed against. You can still sell it back.",
      cannotBorrow: true,
    };
  }
  // The check of the Draw needs the end of the window the page showed, so a Reveal without one gets it fetched now, or the
  // borrow stops here with a sentence: the check is never run without it.
  const endsAt =
    reveal.buybackEndsAt ?? (await (input.fetchWindowEnd ?? defaultWindowEnd)(reveal.card.address));
  if (!endsAt) {
    return {
      ok: false,
      message:
        "We could not read when this Card's buyback ends, so we cannot lend against it right now. Open the Card again and try once more.",
    };
  }
  const windowEnd = BigInt(Math.floor(endsAt.getTime() / 1000));
  const now = input.now ?? BigInt(Math.floor(Date.now() / 1000));
  const deadline = drawDeadline({ limits: limits.limits, windowEnd, now });
  if (!deadline.ok || deadline.deadline < choice.minDeadline) {
    return {
      ok: false,
      message:
        "Too little time is left on this Card's buyback to borrow against it safely. You can keep it or sell it.",
      cannotBorrow: true,
    };
  }
  // The server's own refusals (the test list, paused, the pool's cap, Collector Crypt's allowance) are asked for before the
  // Deposit, and the Deposit is signed only when the server has just said the borrow can go ahead. A refusal, an answer that
  // is not clear (an error status, a timeout, a network error) and an unreadable body all stop here; only `{ ok: true }` and
  // a 404 for the route itself (an older server) go on.
  const answer = await (input.ask ?? askPreflight)({
    player: input.player,
    principal: choice.principal,
    price: reveal.buyback,
    card: reveal.card.address,
  });
  if (answer.refused && "unavailable" in answer) {
    return { ok: false, message: BORROWING_UNAVAILABLE };
  }
  if (answer.refused && answer.reason === "attestor-not-configured") {
    return {
      ok: false,
      message: "Borrowing is not available right now. Keep and Sell still work.",
      cannotBorrow: true,
    };
  }
  if (answer.refused) {
    return {
      ok: false,
      message: plainAttestMessage(
        { ok: false, kind: "refused", reason: answer.reason, message: answer.message },
        "beforeDeposit",
      ),
      cannotBorrow: cannotBorrowReason(answer.reason),
    };
  }
  try {
    return {
      ok: true,
      deps: await (input.loadDeps ?? loadDrawCheckDeps)(address(reveal.card.address), card.standard),
      windowEnd,
      standard: card.standard,
      ruleSet: card.ruleSet ?? null,
    };
  } catch {
    return {
      ok: false,
      message: "We could not read the loan's terms from the Solana network. Try again in a moment.",
    };
  }
}

/**
 * The Deposit, the Quote that names the Custody, the Attestor's signature, the Draw and the simulated trade, stopping
 * at the first thing that fails. `resume` skips the Deposit for a Card already in its Custody.
 *
 * The Deposit comes before the Quote because Collector Crypt quotes only a Custody that holds the Card. A Quote close to its
 * end is waited out (quoteWait.ts): before the Deposit when this browser was handed it for an earlier borrow, after it when
 * it is the one Collector Crypt hands back.
 */
export async function runBorrow(input: {
  wallet: AppWallet;
  limits: LimitsRead;
  reveal: Reveal;
  resume: boolean;
  choice: TicketChoice;
  /** The step the run is on and whether the wallet is asked right now: the wait's three dots follow it. */
  onProgress: (progress: WaitProgress) => void;
  loadDeps?: (card: Address, standard: CardStandard) => Promise<DrawCheckDeps>;
  ask?: typeof askPreflight;
  fetchWindowEnd?: (card: string) => Promise<Date | undefined>;
  readCard?: (card: Address) => Promise<CardInfo>;
  /** Asked when a prediction's terms are not the ones the ticket showed; no stops before anything is signed or placed. */
  confirmBet?: ConfirmBet;
  /** The bet's own seams, replaced in tests. */
  betDeps?: RunDeps;
  /** The clock the waits for a fresh price use, replaced in tests. */
  clock?: QuoteClock;
  /** Stops the run while it waits for a fresh price (Back, or the screen closing). */
  signal?: AbortSignal;
  /** True once the Player pressed Back on the wait while the wallet was asked (not when the screen merely closed). */
  left?: () => boolean;
  /** Mainnet perps: Phoenix's seams, replaced in tests. */
  phoenixState?: (wallet: string) => Promise<unknown>;
  placePhoenix?: (order: Parameters<typeof placePhoenixTrade>[0]) => ReturnType<typeof placePhoenixTrade>;
}): Promise<BorrowOutcome> {
  const { wallet, limits, reveal, resume, onProgress, signal } = input;
  const clock = input.clock ?? realClock;
  const offset = () => clock.offsetMs?.() ?? 0;
  const waitForFreshPrice = async (step: WaitStep, at: number) => {
    onProgress({ step, approving: false, freshPriceAt: at });
    await clock.sleep(Math.max(0, at - clock.now()), signal);
    // the countdown leaves the screen as soon as it is over
    onProgress({ step, approving: false });
  };
  let { choice } = input;
  const network = NETWORK === "mainnet" ? "mainnet" : "devnet";
  const card = address(reveal.card.address);
  let deposited = resume;
  try {
    // Everything that can refuse for a reason known now is settled before the Deposit is signed: after it, the Card is in
    // its Custody and the Player has paid, so only a reason that could not be known may stop the borrow.
    const check = () =>
      preflight({
        player: wallet.address,
        limits,
        reveal,
        choice,
        loadDeps: input.loadDeps,
        phoenixState: input.phoenixState,
        ask: input.ask,
        fetchWindowEnd: input.fetchWindowEnd,
        readCard: input.readCard,
      });
    let early = await check();
    if (!early.ok) return { ok: false, deposited, message: early.message, cannotBorrow: early.cannotBorrow };
    if (!resume) {
      // The Quote this browser was handed last for this Card comes back until it runs out: if it would not outlast the
      // Deposit and the Attestor's floor, wait for the fresh one while the Card is still in the wallet.
      const kept = keptCustodyQuoteExpiry(card, Math.floor((clock.now() + offset()) / 1000));
      const at =
        kept === undefined
          ? undefined
          : freshQuoteAt(kept, clock.now(), QUOTE_READY_SECS + DEPOSIT_ALLOWANCE_SECS, offset());
      if (at !== undefined) {
        await waitForFreshPrice("secure", at);
        // the pool or borrowing itself may have changed during the wait: asked again, still before anything is signed
        early = await check();
        if (!early.ok)
          return { ok: false, deposited, message: early.message, cannotBorrow: early.cannotBorrow };
      }
    }
    if ("pick" in choice) {
      // The bet is what the Player borrows for, so its terms are asked for again while nothing is owed: if the payout has
      // fallen below the minimum the ticket showed, they see the new terms and decide before the Card is deposited.
      const checked = await checkBetBeforeLoan({
        pick: choice.pick,
        network,
        confirm: input.confirmBet,
        deps: input.betDeps,
      });
      if (!checked.ok) {
        return { ok: false, deposited, message: checked.message, cancelled: checked.cancelled };
      }
      choice = { ...choice, pick: checked.pick };
    }
    if ("pm" in choice) {
      const { DEV_LOAN, MAIN_USDC } = await import("./pm/market");
      if (early.deps.config.usdcMint !== (network === "devnet" ? DEV_LOAN : MAIN_USDC))
        throw new Error("The Loan currency cannot fund this market.");
      // the market must take this order now, while nothing is owed
      const { prepare } = await import("./pm/position");
      const { buyOrder } = await import("./pm/bets");
      await prepare(buyOrder(wallet.address, choice.pm, choice.principal));
    }
    if (!resume) {
      signal?.throwIfAborted();
      onProgress({ step: "secure", approving: true });
      await deposit(wallet, card, { standard: early.standard, ruleSet: early.ruleSet });
      deposited = true;
    }
    onProgress({ step: "borrow", approving: false });
    let quote = await requestCustodyQuote(card);
    for (let asked = 1; asked < QUOTE_ASKS; asked++) {
      const at = freshQuoteAt(quote.expiresAt, clock.now(), QUOTE_READY_SECS, offset());
      if (at === undefined) break;
      await waitForFreshPrice("borrow", at);
      onProgress({ step: "borrow", approving: false });
      quote = await requestCustodyQuote(card);
    }
    const { range } = drawLimit(BigInt(quote.price), limits.limits);
    if (!range || choice.principal > range.max) {
      throw new Error(
        "The Quote's price allows a smaller amount to borrow. Go back and choose a smaller amount.",
      );
    }
    const loan = await fetchLoanForCard(card);
    if (loan?.state !== "deposited" || loan.player !== wallet.address) {
      throw new Error("We could not find the deposit for this Card. Reload the page and try again.");
    }
    const shown = {
      termsVersion: DRAW_TERMS_VERSION,
      maxFee: drawFee(choice.principal, limits.limits.feeBps),
      minDeadline: choice.minDeadline,
    };
    const refusal = (attested: Extract<Awaited<ReturnType<typeof requestAttestedDraw>>, { ok: false }>) => ({
      ok: false as const,
      deposited,
      message: plainAttestMessage(attested, "afterDeposit"),
      cannotBorrow: cannotBorrowReason(attested.reason),
      ...(attested.reason === "quote-expired"
        ? { freshPriceAt: freshQuoteReadyAt(quote.expiresAt, clock.now(), offset()) }
        : {}),
      ...(TERMS_CHANGED.has(attested.reason) ? { termsChanged: true } : {}),
      ...(SEAT_GONE.has(attested.reason) ? { seatGone: true } : {}),
    });
    // a seat in a split that is filling rides in the Draw's own transaction; a new split is opened after it, from the wallet
    const seat = "seat" in choice && "split" in choice.seat ? choice.seat : undefined;
    const shownDraw = {
      player: address(wallet.address),
      card,
      ...shown,
      principal: choice.principal,
      loanNumber: loan.loanNumber,
      quote,
      windowEnd: early.windowEnd,
      ...(seat ? { split: { split: address(seat.split), answer: seat.answer } } : {}),
    };
    const ref = { card, loanNumber: loan.loanNumber };
    const ask = (swap?: SwapAsk) =>
      requestAttestedDraw({
        card,
        player: wallet.address,
        principal: choice.principal,
        quote,
        shown,
        email: choice.email,
        ...(swap ? { swap } : {}),
        ...(seat ? { split: seat } : {}),
      });
    if ("pm" in choice) {
      // Ticket 46: the borrow and the bet in one approval, or nothing (bundle only).
      const { pm } = choice;
      const { drawWithBet, readPmMarket } = await import("./pm/bundle");
      const { keepAttempt, settleAttempt } = await import("./pm/position");
      const position = {
        market: pm.market,
        side: pm.side,
        title: pm.title,
        end: pm.end,
        owner: wallet.address,
      };
      let sent = false;
      let attempt: string | undefined;
      try {
        const placed = await drawWithBet(pm, {
          ask,
          check: async (transaction, tableAddress) => {
            const [market, table] = await Promise.all([
              readPmMarket(pm.market),
              loadMarketTable(tableAddress),
            ]);
            return checkDrawTransaction(
              transaction,
              { ...shownDraw, swap: { market, side: pm.side, minOutput: BigInt(pm.minimum) } },
              { ...early.deps, lookupTables: { ...early.deps.lookupTables, ...table } },
            );
          },
          sign: async (transaction) => {
            const bytes = await wallet.signTransaction(fromBase64(transaction));
            return { bytes, signature: transactionSignature(bytes) };
          },
          send: (signed, lastValid) => {
            sent = true;
            return sendAndConfirm(signed.bytes, lastValid);
          },
          borrowed: (signature) => saveLoanReceipt(ref, "borrow", signature),
          track: (state) => {
            if ("pending" in state) {
              attempt = state.pending.signature;
              return keepAttempt(ref, position, state.pending);
            }
            // only this tab's own attempt is settled: another tab's, or the bet that landed, is left as it is
            if (attempt)
              settleAttempt(
                ref,
                attempt,
                "placed" in state ? { ...position, signature: state.placed } : null,
              );
            return "kept";
          },
          approving: () => onProgress({ step: "borrow", approving: true }),
        });
        return placed.kind === "refused" ? refusal(placed.attested) : { ok: true };
      } catch (e) {
        // sent and not known to have failed: it may have landed, and the Card settles it from the chain
        if (sent && !definitelyNotLanded(e)) {
          return {
            ok: false,
            deposited: true,
            unconfirmed: true,
            message: BUNDLE_UNCONFIRMED,
            cannotBorrow: true,
          };
        }
        throw e;
      }
    }
    const attested = await ask();
    if (!attested.ok) return refusal(attested);
    // Before the wallet is asked: the Draw it would sign must say what the ticket showed.
    const verdict = await checkDrawTransaction(attested.transaction, shownDraw, early.deps);
    if (!verdict.ok) throw new Error(verdict.message);
    onProgress({ step: "borrow", approving: true });
    let borrowSignature: string;
    if ("seat" in choice && "machine" in choice.seat) {
      // ticket 77, a new split: the Draw pays the wallet. Nothing sent, or a transaction that cannot have landed, is an
      // ordinary failure; any other error may follow a Loan that is open, so the Card's screen asks the chain.
      const signed = await signDraw(wallet, attested.transaction);
      try {
        borrowSignature = await sendDraw(signed, BigInt(attested.lastValidBlockHeight));
      } catch (e) {
        if (e instanceof NotSent || definitelyNotLanded(e)) throw e;
        return { ok: false, deposited, message: OPEN_BORROW_UNCONFIRMED, unconfirmed: true };
      }
    } else if (seat) {
      // ticket 77: the Draw and the seat are one transaction. The wallet saying no sent nothing. After the send, only a
      // transaction that cannot have landed means nothing was borrowed (its seat most likely went meanwhile); any other
      // error may follow a transaction that landed, so the Card's screen asks the chain.
      const signed = await signDraw(wallet, attested.transaction);
      try {
        borrowSignature = await sendDraw(signed, BigInt(attested.lastValidBlockHeight));
      } catch (e) {
        // a read before the send failed: nothing left, and the run fails as any other that can be tried again
        if (e instanceof NotSent) throw e;
        if (definitelyNotLanded(e)) return { ok: false, deposited, message: SEAT_NOT_TAKEN, seatGone: true };
        return { ok: false, deposited, message: SEAT_UNCONFIRMED, unconfirmed: true };
      }
    } else {
      borrowSignature = await signAndSendDraw(
        wallet,
        attested.transaction,
        BigInt(attested.lastValidBlockHeight),
      );
    }
    saveLoanReceipt(ref, "borrow", borrowSignature);
    // ticket 77: the Loan took the seat in the same transaction; the split's own page follows it from here
    if ("seat" in choice) {
      if ("split" in choice.seat) return { ok: true, seat: choice.seat.split };
      return await openBorrowedSeat({
        wallet,
        open: { ...choice.seat, maxPrice: choice.principal },
        onProgress,
      });
    }
    if ("pick" in choice) {
      // The Loan has paid out. The bet is what the Player borrowed for; if it cannot be placed the Loan stays open, the Card says so
      // and offers the Loan's own exits.
      const placed = await runBet({
        wallet,
        card,
        loanNumber: loan.loanNumber,
        cardSeen: { name: reveal.card.name, imageUrl: reveal.card.imageUrl },
        pick: choice.pick,
        title: choice.title,
        network,
        available: choice.principal,
        onProgress,
        confirm: input.confirmBet,
        deps: input.betDeps,
      });
      if (!placed.ok) {
        return settleFailedBet({
          placed,
          left: input.left?.() ?? false,
          save: input.betDeps?.save ?? saveBet,
          ref,
          owner: wallet.address,
          retry: { loanNumber: loan.loanNumber, pick: choice.pick, title: choice.title },
        });
      }
      return { ok: true, bet: placed.bet };
    }
    onProgress({ step: "place", approving: false });
    return await openPerpTrade({
      wallet: address(wallet.address),
      ref,
      choice: {
        principal: choice.principal,
        market: choice.market,
        side: choice.side,
        leverage: choice.leverage,
      },
      now: Date.now(),
      place:
        input.placePhoenix ??
        ((order) =>
          placePhoenixTrade(order, {
            ...phoenixTradeDeps(wallet),
            approving: (asked) => onProgress({ step: "place", approving: asked }),
          })),
      price: fetchMarketPrice,
    });
  } catch (e) {
    // only Back stops a run: a wallet that declines throws an AbortError too, and reads as a decline
    if (isStopped(e) && signal?.aborted) {
      return { ok: false, deposited, message: "The borrow was stopped.", stopped: true };
    }
    return { ok: false, deposited, message: describeError(e) };
  }
}
