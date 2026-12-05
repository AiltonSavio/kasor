import { drawDeadline, drawFee } from "@kasor/sdk";
import {
  type Address,
  address,
  isSolanaError,
  SOLANA_ERROR__JSON_RPC__SERVER_ERROR_SEND_TRANSACTION_PREFLIGHT_FAILURE,
} from "@solana/kit";
import {
  BEFORE_DEPOSIT_TAIL,
  cannotBorrowReason,
  PLAIN,
  plainAttestMessage,
  SEAT_GONE,
  TERMS_CHANGED,
} from "../attestMessages";
import { drawLimit } from "../borrow";
import { definitelyNotLanded, type LimitsRead, NotSent, transactionSignature } from "../chain";
import type { PreflightAnswer } from "../draw";
import { DRAW_TERMS_VERSION, type DrawCheckDeps } from "../drawCheck";
import { readEmail } from "../emailField";
import { knownErrorWords, type Reveal } from "../flow";
import { followUpOf } from "../followUps";
import type { AfterResult, Carry, KeptAttempt } from "../followUps/port";
import type { LoanRef } from "../loanRef";
import type { CardStandard } from "../loans";
import type { ConfirmBet } from "../predictRun";
import { DEPOSIT_ALLOWANCE_SECS, freshQuoteAt, freshQuoteReadyAt, QUOTE_READY_SECS } from "../quoteWait";
import type { ChoiceOf, FollowUpKind, TicketChoice } from "../ticketChoice";
import type { WaitProgress, WaitStep } from "../wait";
import { limitSentence } from "../waitWords";
import type { AppWallet } from "../wallet/types";
import type { BorrowPorts } from "./ports";

/** Why a run stopped before its follow-up: each is a value the session shows, never a throw to the screen. */
export type StopWhy =
  | "refused"
  | "cannot-borrow"
  | "new-terms"
  | "price-spent"
  | "seat-gone"
  | "bet-moved"
  | "already-borrowed"
  | "cancelled"
  | "failed";

export class BorrowStop extends Error {
  constructor(
    readonly why: StopWhy,
    message: string,
    readonly freshPriceAt?: number,
  ) {
    super(message);
    this.name = "BorrowStop";
  }
}

export const BORROWING_UNAVAILABLE =
  "Borrowing is not available right now. Try again in a moment. Keep and Sell still work.";

const CHECK_SLOW =
  "The check before borrowing took too long to answer. Try again in a moment. Keep and Sell still work.";

function notClearMessage(answer: Extract<PreflightAnswer, { unavailable: true }>): string {
  if (answer.reason === "rate-limited")
    return `${limitSentence(answer.retryAfterSecs)} Keep and Sell still work.`;
  if (answer.reason === "preflight-timeout") return CHECK_SLOW;
  const known = answer.cause === undefined ? undefined : PLAIN[answer.cause];
  return known ? known + BEFORE_DEPOSIT_TAIL : BORROWING_UNAVAILABLE;
}

export const SEAT_NOT_TAKEN =
  "The seat was not taken, so nothing was borrowed: someone may have taken it first. Go back and pick another.";

export const DRAW_REFUSED = "The Solana network refused the borrow before it went through.";

/** The step a failure the app cannot name happened in, so the wait never falls to "Something went wrong". */
const STAGE = {
  quote: "We could not get Collector Crypt's price for your Card.",
  deposit: "We could not read your Card's deposit from the Solana network.",
  attest: PLAIN["attestor-unreachable"] as string,
  check: "We could not check the loan before you sign it.",
  sign: "Your wallet could not sign the borrow.",
  send: "We could not send the borrow to the Solana network.",
} as const;

/** A failure with words of its own as it is; any other as its step's words. */
function named(stage: keyof typeof STAGE, e: unknown): unknown {
  if (e instanceof BorrowStop || knownErrorWords(e) !== undefined) return e;
  console.error(e);
  return new Error(STAGE[stage], { cause: e });
}

async function staged<T>(stage: keyof typeof STAGE, work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (e) {
    throw named(stage, e);
  }
}

/** The program logs of a send the network refused in simulation; undefined for any other failure. */
function refusalLogs(error: unknown): readonly string[] | undefined {
  for (let e: unknown = error, depth = 0; e instanceof Error && depth < 4; e = e.cause, depth++) {
    if (isSolanaError(e, SOLANA_ERROR__JSON_RPC__SERVER_ERROR_SEND_TRANSACTION_PREFLIGHT_FAILURE))
      return (e.context as { logs?: readonly string[] | null }).logs ?? [];
  }
  return undefined;
}

const QUOTE_ASKS = 4;

export type DrawReads = {
  deps: DrawCheckDeps;
  windowEnd: bigint;
  standard: CardStandard;
  ruleSet: Address | null;
};

export type Preflight = ({ ok: true } & DrawReads) | { ok: false; message: string; cannotBorrow?: boolean };

/** What can be known before anything is signed, whatever the follow-up. */
export async function checkBeforeDeposit(
  ports: BorrowPorts,
  input: {
    player: string;
    limits: LimitsRead;
    reveal: Reveal;
    choice: Pick<TicketChoice, "principal" | "minDeadline" | "email">;
    now: bigint;
    /** The Card is in its Custody, so the Attestor's own check is left to the Attestor. */
    inCustody?: boolean;
  },
): Promise<Preflight> {
  const { limits, reveal, choice } = input;
  const { range } = drawLimit(reveal.buyback, limits.limits);
  if (!range || choice.principal < range.min || choice.principal > range.max) {
    return { ok: false, message: "That amount is not one this Card allows. Go back and choose another." };
  }
  if (choice.email !== undefined && readEmail(choice.email).kind !== "ok") {
    return { ok: false, message: "That email address does not look right. Fix it or leave it out." };
  }
  let card: Awaited<ReturnType<BorrowPorts["card"]["read"]>>;
  try {
    card = await ports.card.read(address(reveal.card.address), address(input.player));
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
  const endsAt = reveal.buybackEndsAt ?? (await ports.card.windowEnd(reveal.card.address));
  if (!endsAt) {
    return {
      ok: false,
      message:
        "We could not read when this Card's buyback ends, so we cannot lend against it right now. Open the Card again and try once more.",
    };
  }
  const windowEnd = BigInt(Math.floor(endsAt.getTime() / 1000));
  const deadline = drawDeadline({ limits: limits.limits, windowEnd, now: input.now });
  if (!deadline.ok || deadline.deadline < choice.minDeadline) {
    return {
      ok: false,
      message:
        "Too little time is left on this Card's buyback to borrow against it safely. You can keep it or sell it.",
      cannotBorrow: true,
    };
  }
  const answer: PreflightAnswer = input.inCustody
    ? { refused: false }
    : await ports.attestor.preflight({
        player: input.player,
        principal: choice.principal,
        price: reveal.buyback,
        card: reveal.card.address,
      });
  if (answer.refused && "unavailable" in answer) return { ok: false, message: notClearMessage(answer) };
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
      deps: await ports.drawCheck.load(address(reveal.card.address), card.standard),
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

/** What a run is handed by the session: the guarded wallet, its signal and where to report. */
export type RunHooks = {
  wallet: AppWallet;
  signal: AbortSignal;
  current: () => boolean;
  progress: (progress: WaitProgress) => void;
  confirm: ConfirmBet;
  /** The Card went into its Custody during this run. */
  deposited: () => void;
  /** The Draw was sent and its answer lost: it is being resolved with the chain. */
  unconfirmed: () => void;
};

function stopped(checked: Extract<Preflight, { ok: false }>): BorrowStop {
  return new BorrowStop(checked.cannotBorrow ? "cannot-borrow" : "refused", checked.message);
}

/**
 * The main path, with no branch on the follow-up's kind: checks, Deposit, a fresh Quote, the Attestor and the Draw
 * check, sign and land. It returns the Loan the Draw opened; every other outcome is a `BorrowStop` or a throw, caught by
 * the caller in one place. `deposited` skips the Deposit for a Card already in its Custody.
 *
 * The Deposit comes before the Quote because Collector Crypt quotes only a Custody that holds the Card. A Quote close to
 * its end is waited out (quoteWait.ts): before the Deposit when this browser was handed it for an earlier borrow, after it
 * when it is the one Collector Crypt hands back.
 */
export async function drawFor<K extends FollowUpKind>(
  ports: BorrowPorts,
  reveal: Reveal,
  request: { choice: ChoiceOf<K>; limits: LimitsRead },
  deposited: boolean,
  run: RunHooks,
): Promise<{ ref: LoanRef; choice: ChoiceOf<K> }> {
  const { limits } = request;
  const { wallet, signal, progress, clock } = { ...run, clock: ports.clock };
  const offset = () => clock.offsetMs?.() ?? 0;
  const waitForFreshPrice = async (step: WaitStep, at: number) => {
    progress({ step, approving: false, freshPriceAt: at });
    await clock.sleep(Math.max(0, at - clock.now()), signal);
    progress({ step, approving: false });
  };
  const followUp = followUpOf(ports.followUps, request.choice);
  let choice = request.choice;
  const card = address(reveal.card.address);
  // The Attestor's check holds back a Deposit, so it is asked before one and again after a wait for a fresh price.
  // A Card in its Custody has no Deposit left to hold back: the Attestor itself answers moments later.
  const check = (inCustody: boolean) =>
    checkBeforeDeposit(ports, {
      player: wallet.address,
      limits,
      reveal,
      choice,
      now: BigInt(Math.floor(Date.now() / 1000)),
      inCustody,
    });
  let early = await check(deposited);
  if (!early.ok) throw stopped(early);
  if (!deposited) {
    const kept = ports.custody.keptExpiry(card, Math.floor((clock.now() + offset()) / 1000));
    const at =
      kept === undefined
        ? undefined
        : freshQuoteAt(kept, clock.now(), QUOTE_READY_SECS + DEPOSIT_ALLOWANCE_SECS, offset());
    if (at !== undefined) {
      await waitForFreshPrice("secure", at);
      early = await check(false);
      if (!early.ok) throw stopped(early);
    }
  }
  const { deps, windowEnd, standard, ruleSet } = early;
  if (followUp.check) {
    const checkFollowUp = followUp.check;
    const checked = await staged("check", () =>
      checkFollowUp({
        choice,
        player: wallet.address,
        network: ports.network,
        config: deps.config,
        confirm: run.confirm,
      }),
    );
    if (!checked.ok) {
      const why = checked.cancelled ? "cancelled" : checked.chooseAgain ? "bet-moved" : "refused";
      throw new BorrowStop(why, checked.message);
    }
    choice = checked.choice;
  }
  if (!deposited) {
    signal.throwIfAborted();
    progress({ step: "secure", approving: true });
    await ports.chain.deposit(wallet, card, { standard, ruleSet });
    run.deposited();
  }
  progress({ step: "borrow", approving: false });
  let quote = await staged("quote", () => ports.custody.quote(card));
  for (let asked = 1; asked < QUOTE_ASKS; asked++) {
    const at = freshQuoteAt(quote.expiresAt, clock.now(), QUOTE_READY_SECS, offset());
    if (at === undefined) break;
    await waitForFreshPrice("borrow", at);
    quote = await staged("quote", () => ports.custody.quote(card));
  }
  const { range } = drawLimit(BigInt(quote.price), limits.limits);
  if (!range || choice.principal > range.max) {
    throw new Error(
      "The Quote's price allows a smaller amount to borrow. Go back and choose a smaller amount.",
    );
  }
  const loan = await staged("deposit", () => ports.card.loan(card));
  if (loan?.state !== "deposited" || loan.player !== wallet.address) {
    throw new Error("We could not find the deposit for this Card. Reload the page and try again.");
  }
  const ref = { card, loanNumber: loan.loanNumber };
  const shown = {
    termsVersion: DRAW_TERMS_VERSION,
    maxFee: drawFee(choice.principal, limits.limits.feeBps),
    minDeadline: choice.minDeadline,
  };
  const attested = await staged("attest", () =>
    ports.attestor.attest({
      card,
      player: address(wallet.address),
      principal: choice.principal,
      quote,
      shown,
      email: choice.email,
      ...followUp.rider?.ask(choice),
    }),
  );
  if (!attested.ok) {
    const message = plainAttestMessage(attested);
    if (SEAT_GONE.has(attested.reason)) throw new BorrowStop("seat-gone", message);
    if (TERMS_CHANGED.has(attested.reason)) throw new BorrowStop("new-terms", message);
    if (attested.reason === "quote-expired")
      throw new BorrowStop("price-spent", message, freshQuoteReadyAt(quote.expiresAt, clock.now(), offset()));
    if (attested.reason === "loan-already-drawn") throw new BorrowStop("already-borrowed", message);
    throw new BorrowStop(cannotBorrowReason(attested.reason) ? "cannot-borrow" : "refused", message);
  }
  const rider = followUp.rider;
  const verdict = await staged("check", async () => {
    const expected = rider ? await rider.expect(choice, attested) : undefined;
    return ports.drawCheck.check(
      attested.transaction,
      {
        player: address(wallet.address),
        card,
        ...shown,
        principal: choice.principal,
        loanNumber: loan.loanNumber,
        quote,
        windowEnd,
        ...expected?.shown,
      },
      expected?.tables ? { ...deps, lookupTables: { ...deps.lookupTables, ...expected.tables } } : deps,
    );
  });
  if (!verdict.ok) throw new Error(verdict.message);
  progress({ step: "borrow", approving: true });
  const signed = await staged("sign", () => ports.chain.sign(wallet, attested.transaction));
  const attempt: KeptAttempt = {
    signature: transactionSignature(signed),
    lastValidBlockHeight: BigInt(attested.lastValidBlockHeight),
  };
  const record = followUp.rider?.record;
  const at = { ref, choice, owner: wallet.address, attempt };
  if (record) {
    const kept = await record.keep(at);
    if (!kept.ok) throw new Error(kept.message);
  }
  const notLanded = async (e: unknown): Promise<never> => {
    await record?.resolve({ ...at, landed: false });
    if (!(e instanceof NotSent) && followUp.rider?.notLanded === "seat-gone")
      throw new BorrowStop("seat-gone", SEAT_NOT_TAKEN);
    const logs = refusalLogs(e);
    if (logs) {
      const own = followUp.rider?.refused?.(logs);
      throw new BorrowStop(own?.why ?? "refused", own?.message ?? DRAW_REFUSED);
    }
    throw named("send", e);
  };
  try {
    await ports.chain.send(signed, attempt.lastValidBlockHeight);
  } catch (e) {
    if (e instanceof NotSent || definitelyNotLanded(e)) await notLanded(e);
    run.unconfirmed();
    const known = await ports.chain.resolve(attempt, signal);
    if (!known.landed) await notLanded(known.error);
  }
  ports.receipts.borrowed(ref, attempt.signature);
  await record?.resolve({ ...at, landed: true });
  return { ref, choice };
}

/** The follow-up's action once the Draw has landed, or again with what its failed try carried. */
export async function placeAfter<K extends FollowUpKind>(
  ports: BorrowPorts,
  reveal: Reveal,
  landed: { ref: LoanRef; choice: ChoiceOf<K> },
  run: RunHooks,
  carry?: Carry<K>,
): Promise<AfterResult<K>> {
  const followUp = followUpOf(ports.followUps, landed.choice);
  if (!followUp.after) return { ok: true, placed: {} };
  return followUp.after({
    choice: landed.choice,
    ref: landed.ref,
    reveal,
    network: ports.network,
    wallet: run.wallet,
    progress: run.progress,
    confirm: run.confirm,
    current: run.current,
    carry,
  });
}
