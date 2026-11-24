import { address } from "@solana/kit";
import type { TicketChoice } from "@/components/TradeTicket";
import { approvalLine } from "./approval";
import { cannotBorrowReason, plainAttestMessage } from "./attestMessages";
import { drawRange, feeFor } from "./borrow";
import type { LimitsRead } from "./chain";
import { requestAttestedDraw, requestCustodyQuote, signAndSendDraw } from "./draw";
import { checkDrawTransaction, DRAW_TERMS_VERSION } from "./drawCheck";
import { describeError, type Reveal } from "./flow";
import { fetchLoanForCard } from "./loans";
import { fetchMarketPrice, fillTrade, requestSimulatedTrade, saveTrade } from "./trade";
import { deposit } from "./txs";
import type { AppWallet } from "./wallet/types";

export type BorrowOutcome =
  | { ok: true }
  /** `deposited`: the Card is now in its Custody (or was), so the Player can continue or take it back. */
  | { ok: false; deposited: boolean; message: string; cannotBorrow?: boolean };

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
}): Promise<BorrowOutcome> {
  const { wallet, limits, reveal, resume, choice, onProgress } = input;
  const card = address(reveal.card.address);
  let deposited = resume;
  try {
    if (!resume) {
      onProgress(approvalLine(wallet.name, "Deposit"));
      await deposit(wallet, card);
      deposited = true;
    }
    onProgress("Asking Collector Crypt for a Quote that names the Custody");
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
    onProgress("Asking the Attestor to sign the loan");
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
    const verdict = checkDrawTransaction(attested.transaction, {
      player: address(wallet.address),
      ...shown,
      principal: choice.principal,
      loanNumber: loan.loanNumber,
    });
    if (!verdict.ok) throw new Error(verdict.message);
    onProgress(approvalLine(wallet.name, "Borrow"));
    await signAndSendDraw(wallet, attested.transaction, BigInt(attested.lastValidBlockHeight));
    onProgress("Placing the simulated trade");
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
