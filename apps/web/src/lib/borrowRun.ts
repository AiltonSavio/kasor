import { address } from "@solana/kit";
import type { TicketChoice } from "@/components/TradeTicket";
import { approvalLine } from "./approval";
import { plainAttestMessage } from "./attestMessages";
import { drawRange } from "./borrow";
import type { LimitsRead } from "./chain";
import { requestAttestedDraw, requestCustodyQuote, signAndSendDraw } from "./draw";
import { describeError, type Reveal } from "./flow";
import { fetchMarketPrice, fillTrade, requestSimulatedTrade, saveTrade } from "./trade";
import { deposit } from "./txs";
import type { AppWallet } from "./wallet/types";

export type BorrowOutcome =
  | { ok: true }
  /** `deposited`: the Card is now in its Custody (or was), so the Player can continue or take it back. */
  | { ok: false; deposited: boolean; message: string };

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
    onProgress("Asking the Attestor to sign the loan");
    const attested = await requestAttestedDraw({
      card,
      player: wallet.address,
      principal: choice.principal,
      quote,
    });
    if (!attested.ok) throw new Error(plainAttestMessage(attested));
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
