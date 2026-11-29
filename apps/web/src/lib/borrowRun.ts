import { type Address, address } from "@solana/kit";
import type { TicketChoice } from "@/components/TradeTicket";
import { cannotBorrowReason, plainAttestMessage } from "./attestMessages";
import { deadlineFor, drawRange, feeFor, PERPS_MIN_COLLATERAL } from "./borrow";
import { fetchBuyback } from "./cardData";
import type { LimitsRead } from "./chain";
import { NETWORK } from "./config";
import { askPreflight, requestAttestedDraw, requestCustodyQuote, signAndSendDraw } from "./draw";
import { checkDrawTransaction, DRAW_TERMS_VERSION, type DrawCheckDeps, loadDrawCheckDeps } from "./drawCheck";
import { readEmail } from "./emailField";
import { describeError, type Reveal } from "./flow";
import { fetchLoanForCard } from "./loans";
import { formatUsdc } from "./money";
import type { StoredBet } from "./predict/store";
import {
  type BetPick,
  type ConfirmBet,
  checkBetBeforeLoan,
  type RunDeps,
  runBet,
  saveBet,
} from "./predictRun";
import { saveLoanReceipt } from "./receipts";
import { fetchMarketPrice, fillTrade, requestSimulatedTrade, type SimulatedTrade, saveTrade } from "./trade";
import { deposit } from "./txs";
import { type CardInfo, fetchCardInfo } from "./useYours";
import type { WaitProgress } from "./wait";
import type { AppWallet } from "./wallet/types";

export type BorrowOutcome =
  /** The Loan paid out: the trade it opened, or the bet it placed. */
  | { ok: true; trade?: SimulatedTrade; bet?: StoredBet; betFailed?: undefined }
  /** The Loan paid out but the bet was not placed: `retry` is what placing it again needs. */
  | { ok: true; betFailed: string; retry?: { loanNumber: bigint; pick: BetPick; title: string } }
  /**
   * `deposited`: the Card is now in its Custody (or was), so the Player can continue or take it back. `cancelled`: the Player
   * was shown a bet's new terms before the Loan and said no, so nothing was borrowed.
   */
  | { ok: false; deposited: boolean; message: string; cannotBorrow?: boolean; cancelled?: boolean };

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
  | { ok: true; deps: DrawCheckDeps; windowEnd: bigint; standard: "core" | "pnft"; ruleSet: Address | null }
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
  loadDeps?: (card: Address, standard: "core" | "pnft") => Promise<DrawCheckDeps>;
  ask?: typeof askPreflight;
  /** The end of the Card's Buyback Window, fetched when the Reveal in hand does not carry it. */
  fetchWindowEnd?: (card: string) => Promise<Date | undefined>;
  /** What the Card is on chain: its standard decides the Deposit, the Draw check and the exits. */
  readCard?: (card: Address) => Promise<CardInfo>;
}): Promise<Preflight> {
  const { limits, reveal, choice } = input;
  const range = drawRange(reveal.buyback, limits.limits);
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
 */
export async function runBorrow(input: {
  wallet: AppWallet;
  limits: LimitsRead;
  reveal: Reveal;
  resume: boolean;
  choice: TicketChoice;
  /** The step the run is on and whether the wallet is asked right now: the wait's three dots follow it. */
  onProgress: (progress: WaitProgress) => void;
  loadDeps?: (card: Address, standard: "core" | "pnft") => Promise<DrawCheckDeps>;
  ask?: typeof askPreflight;
  fetchWindowEnd?: (card: string) => Promise<Date | undefined>;
  readCard?: (card: Address) => Promise<CardInfo>;
  /** Asked when a prediction's terms are not the ones the ticket showed; no stops before anything is signed or placed. */
  confirmBet?: ConfirmBet;
  /** The bet's own seams, replaced in tests. */
  betDeps?: RunDeps;
}): Promise<BorrowOutcome> {
  const { wallet, limits, reveal, resume, onProgress } = input;
  let { choice } = input;
  const network = NETWORK === "mainnet" ? "mainnet" : "devnet";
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
      fetchWindowEnd: input.fetchWindowEnd,
      readCard: input.readCard,
    });
    if (!early.ok) return { ok: false, deposited, message: early.message, cannotBorrow: early.cannotBorrow };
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
    const pmOrder =
      "pm" in choice
        ? {
            kind: "buy" as const,
            market: choice.pm.market,
            side: choice.pm.side,
            owner: wallet.address,
            amount: Number(choice.principal),
            minimum: choice.pm.minimum,
          }
        : undefined;
    if (pmOrder) {
      const { DEV_LOAN, MAIN_USDC } = await import("./pm/market");
      if (early.deps.config.usdcMint !== (network === "devnet" ? DEV_LOAN : MAIN_USDC))
        throw new Error("The Loan currency cannot fund this market.");
      const { prepare } = await import("./pm/position");
      await prepare(pmOrder);
    }
    if (!resume) {
      onProgress({ step: "secure", approving: true });
      await deposit(wallet, card, { standard: early.standard, ruleSet: early.ruleSet });
      deposited = true;
    }
    onProgress({ step: "borrow", approving: false });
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
        message: plainAttestMessage(attested, "afterDeposit"),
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
        windowEnd: early.windowEnd,
      },
      early.deps,
    );
    if (!verdict.ok) throw new Error(verdict.message);
    onProgress({ step: "borrow", approving: true });
    const borrowSignature = await signAndSendDraw(
      wallet,
      attested.transaction,
      BigInt(attested.lastValidBlockHeight),
    );
    const ref = { card, loanNumber: loan.loanNumber };
    saveLoanReceipt(ref, "borrow", borrowSignature);
    if ("pm" in choice) {
      try {
        if (!pmOrder) throw new Error("Market details are unavailable.");
        const { remember, submitOrder } = await import("./pm/position");
        const position = { ...choice.pm, owner: wallet.address };
        remember(ref, position);
        onProgress({ step: "place", approving: true });
        const signature = await submitOrder(wallet, pmOrder);
        remember(ref, { ...position, signature });
        return { ok: true };
      } catch {
        return {
          ok: true,
          betFailed: "Your Loan is open. Check your wallet position on the Card before placing another bet.",
        };
      }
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
        (input.betDeps?.save ?? saveBet)({
          kind: "failed",
          ...ref,
          owner: wallet.address,
          message: placed.message,
        });
        return {
          ok: true,
          betFailed: placed.message,
          retry: { loanNumber: loan.loanNumber, pick: choice.pick, title: choice.title },
        };
      }
      return { ok: true, bet: placed.bet };
    }
    onProgress({ step: "place", approving: false });
    const requested = requestSimulatedTrade({
      ...ref,
      market: choice.market,
      side: choice.side,
      leverage: choice.leverage,
      collateral: choice.principal,
      now: Date.now(),
    });
    saveTrade(requested);
    try {
      const filled = fillTrade(requested, await fetchMarketPrice(choice.market), Date.now());
      saveTrade(filled);
      return { ok: true, trade: filled };
    } catch {
      // the Card screen fills the order when it can read a price
    }
    return { ok: true, trade: requested };
  } catch (e) {
    return { ok: false, deposited, message: describeError(e) };
  }
}
