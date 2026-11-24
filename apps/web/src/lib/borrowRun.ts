import { address } from "@solana/kit";
import type { TicketChoice } from "@/components/TradeTicket";
import { approvalLine } from "./approval";
import { cannotBorrowReason, plainAttestMessage } from "./attestMessages";
import { deadlineFor, drawRange, feeFor } from "./borrow";
import type { LimitsRead } from "./chain";
import { askPreflight, requestAttestedDraw, requestCustodyQuote, signAndSendDraw } from "./draw";
import { checkDrawTransaction, DRAW_TERMS_VERSION, type DrawCheckDeps, loadDrawCheckDeps } from "./drawCheck";
import { readEmail } from "./emailField";
import { describeError, type Reveal } from "./flow";
import { fetchLoanForCard } from "./loans";
import { fetchMarketPrice, fillTrade, requestSimulatedTrade, saveTrade } from "./trade";
import { deposit } from "./txs";
import type { AppWallet } from "./wallet/types";

export type BorrowOutcome =
  | { ok: true }
  /** `deposited`: the Card is now in its Custody (or was), so the Player can continue or take it back. */
  | { ok: false; deposited: boolean; message: string; cannotBorrow?: boolean };

type Preflight = { ok: true; deps: DrawCheckDeps } | { ok: false; message: string; cannotBorrow?: boolean };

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
  loadDeps?: () => Promise<DrawCheckDeps>;
  ask?: typeof askPreflight;
}): Promise<Preflight> {
  const { limits, reveal, choice } = input;
  const range = drawRange(reveal.buyback, limits.limits);
  if (!range || choice.principal < range.min || choice.principal > range.max) {
    return { ok: false, message: "That amount is not one this Card allows. Go back and choose another." };
  }
  if (choice.email !== undefined && readEmail(choice.email).kind !== "ok") {
    return { ok: false, message: "That email address does not look right. Fix it or leave it out." };
  }
  const windowEnd = reveal.buybackEndsAt ? BigInt(Math.floor(reveal.buybackEndsAt.getTime() / 1000)) : 0n;
  const now = input.now ?? BigInt(Math.floor(Date.now() / 1000));
  const deadline = deadlineFor(now, windowEnd, limits.limits);
  if (!deadline.ok || deadline.deadline < choice.minDeadline) {
    return {
      ok: false,
      message:
        "Too little time is left on this Card's buyback to borrow against it safely. You can keep it or sell it.",
      cannotBorrow: true,
    };
  }
  // The server's own refusals (the test list, paused, the pool's cap, Collector Crypt's allowance) are asked for before the
  // Deposit. Only a clear refusal stops here; a missing route or a network error does not block, because the real path
  // still refuses on its own.
  const answer = await (input.ask ?? askPreflight)({
    player: input.player,
    principal: choice.principal,
    price: reveal.buyback,
  });
  if (answer.refused) {
    return {
      ok: false,
      message: plainAttestMessage({
        ok: false,
        kind: "refused",
        reason: answer.reason,
        message: answer.message,
      }),
      cannotBorrow: cannotBorrowReason(answer.reason),
    };
  }
  try {
    return { ok: true, deps: await (input.loadDeps ?? loadDrawCheckDeps)() };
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
 */
export async function runBorrow(input: {
  wallet: AppWallet;
  limits: LimitsRead;
  reveal: Reveal;
  resume: boolean;
  choice: TicketChoice;
  onProgress: (line: string) => void;
  loadDeps?: () => Promise<DrawCheckDeps>;
  ask?: typeof askPreflight;
}): Promise<BorrowOutcome> {
  const { wallet, limits, reveal, resume, choice, onProgress } = input;
  const card = address(reveal.card.address);
  let deposited = resume;
  try {
    // Everything that can refuse for a reason known now is settled before the Deposit is signed: after it, the Card is in
    // its Custody and the Player has paid, so only a reason that could not be known may stop the borrow.
    const early = await preflight({
      player: wallet.address,
      limits,
      reveal,
      choice,
      loadDeps: input.loadDeps,
      ask: input.ask,
    });
    if (!early.ok) return { ok: false, deposited, message: early.message, cannotBorrow: early.cannotBorrow };
    if (!resume) {
      onProgress(approvalLine(wallet.name, true));
      await deposit(wallet, card);
      deposited = true;
    }
    onProgress("Getting your loan ready");
    const quote = await requestCustodyQuote(card);
    const range = drawRange(BigInt(quote.price), limits.limits);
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
      maxFee: feeFor(choice.principal, limits.limits.feeBps),
      minDeadline: choice.minDeadline,
    };
    const attested = await requestAttestedDraw({
      card,
      player: wallet.address,
      principal: choice.principal,
      quote,
      shown,
      email: choice.email,
    });
    if (!attested.ok) {
      return {
        ok: false,
        deposited,
        message: plainAttestMessage(attested),
        cannotBorrow: cannotBorrowReason(attested.reason),
      };
    }
    // Before the wallet is asked: the Draw it would sign must say what the ticket showed.
    const verdict = await checkDrawTransaction(
      attested.transaction,
      {
        player: address(wallet.address),
        card,
        ...shown,
        principal: choice.principal,
        loanNumber: loan.loanNumber,
        quote,
        ...(reveal.buybackEndsAt
          ? { windowEnd: BigInt(Math.floor(reveal.buybackEndsAt.getTime() / 1000)) }
          : {}),
      },
      early.deps,
    );
    if (!verdict.ok) throw new Error(verdict.message);
    onProgress(approvalLine(wallet.name, false));
    await signAndSendDraw(wallet, attested.transaction, BigInt(attested.lastValidBlockHeight));
    onProgress("Placing the trade");
    const requested = requestSimulatedTrade({
      card,
      market: choice.market,
      side: choice.side,
      leverage: choice.leverage,
      collateral: choice.principal,
      now: Date.now(),
    });
    saveTrade(requested);
    try {
      saveTrade(fillTrade(requested, await fetchMarketPrice(choice.market), Date.now()));
    } catch {
      // the Card screen fills the order when it can read a price
    }
    return { ok: true };
  } catch (e) {
    return { ok: false, deposited, message: describeError(e) };
  }
}
