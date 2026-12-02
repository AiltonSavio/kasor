"use client";

import { address } from "@solana/kit";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { feeFor } from "@/lib/borrow";
import { type BorrowOutcome, continueAfter, openBorrowedSeat, runBorrow } from "@/lib/borrowRun";
import { packOf } from "@/lib/cardData";
import { type LimitsRead, readLimits } from "@/lib/chain";
import { readWalletPayout } from "@/lib/claim";
import { NETWORK } from "@/lib/config";
import { describeError, type Reveal, SalePriceChanged, sellCard } from "@/lib/flow";
import { browserStore, recordSalePayout, recordSold } from "@/lib/history";
import { justRippedPurchase, takeJustRipped } from "@/lib/justRipped";
import { refOf } from "@/lib/loanRef";
import { fetchLoanForCard } from "@/lib/loans";
import { formatOwed, formatUsdc } from "@/lib/money";
import { rippedFrom } from "@/lib/packSelection";
import type { Pack } from "@/lib/packs";
import { openPerpTrade } from "@/lib/perpOpen";
import { perpResultLines } from "@/lib/perpWords";
import { phoenixTradeDeps } from "@/lib/phoenixDeps";
import { placePhoenixTrade } from "@/lib/phoenixTrade";
import { type OutcomeTone, outcomeTone } from "@/lib/predict/outcome";
import { paysLine } from "@/lib/predict/question";
import type { StoredBet } from "@/lib/predict/store";
import { type BetFigures, type ConfirmBet, runBet, saveBet } from "@/lib/predictRun";
import type { PurchaseView } from "@/lib/purchaseView";
import { moneyMustWait } from "@/lib/purchaseWords";
import { loadReceipt, type Receipt, saveLoanReceipt, saveReceipt } from "@/lib/receipts";
import { CARDS, cardPath, splitPath } from "@/lib/routes";
import { SIMULATED_RESULT_LINE } from "@/lib/simulated";
import type { BorrowKind } from "@/lib/stepWords";
import { type TicketSelection, ticketPath } from "@/lib/ticketAddress";
import { fetchMarketPrice, type SimulatedTrade } from "@/lib/trade";
import { reclaimUndrawn } from "@/lib/txs";
import { usePurchases } from "@/lib/usePurchases";
import {
  handOverToCard,
  handOverToLoan,
  startWait,
  type WaitAction,
  type WaitEvent,
  type WaitState,
  waitActions,
  waitReduce,
} from "@/lib/wait";
import { ActionWait } from "./ActionWait";
import { Badge } from "./Badge";
import { BetConfirm } from "./BetConfirm";
import { Button } from "./Button";
import { CardImage } from "./CardImage";
import { CardWait } from "./CardWait";
import { OwnedScreen } from "./OwnedScreen";
import { SeatTicket } from "./SeatTicket";
import { CardScreenSkeleton } from "./Skeletons";
import { SoldView } from "./SoldView";
import { Stage } from "./Stage";
import { TradeTicket } from "./TradeTicket";
import { guardWallet, RunStopped, useActionRun, watchApproval, withConfirmedPayout } from "./useActionRun";
import { useReceipt } from "./useReceipt";
import { useWallet } from "./WalletContext";

/**
 * A Card the Player holds, or has deposited without drawing: its slab, Buyback Price, Sell and Borrow and trade. The
 * borrow sheet opens over it; a successful Draw moves to the same address, which then shows the Loan.
 */
/** How long a taken seat's wait stays on its last step before the split's page (ticket 77). */
const SEAT_STEP_MS = 1_500;

export function OwnedCard({
  reveal,
  selection,
  pressedAt,
  onPressUsed,
  checkingTicket,
  resume,
  borrowable,
  onChanged,
  onLoanOpen,
  onWaiting,
  bets,
}: {
  reveal: Reveal;
  selection?: TicketSelection;
  /** Ticket 77: the price the split screen's Borrow & take was pressed at, for its seat ticket. */
  pressedAt?: bigint;
  /** The seat ticket used that press (or saw another price): it is gone, so the ticket shown again never presses. */
  onPressUsed?: () => void;
  checkingTicket?: boolean;
  /** The bets placed with this Card on Loans that are now closed, each with the way to its own screen. */
  bets?: React.ReactNode;
  resume: boolean;
  /** False for a Card the program cannot hold: it can be sold back but not borrowed against. */
  borrowable: boolean;
  /** Read the Card again; resolves once its screen shows what it read. */
  onChanged: () => void | Promise<void>;
  /** A Loan on this Card has just paid out: its screen shows the live Card, then Repay or Give up when one was chosen. */
  onLoanOpen: (then?: "repay" | "giveup") => void;
  /** A borrow's wait is on the stage (true) or has left it (false). */
  onWaiting?: (waiting: boolean) => void;
}) {
  const { wallet, openConnect } = useWallet();
  // Straight after a rip the Card's delivery is confirmed but not final for a few seconds: Sell and Borrow wait for it.
  const { purchases } = usePurchases(wallet?.address);

  const router = useRouter();
  const [limits, setLimits] = useState<LimitsRead>();
  const card = reveal.card.address;
  const openedFromCard = useRef<"borrow" | "continue" | undefined>(undefined);
  const select = useCallback(
    (next: TicketSelection) => {
      window.history.replaceState(
        { ticketFrom: window.history.state?.ticketFrom },
        "",
        ticketPath(card, next),
      );
    },
    [card],
  );
  const previousChoice = useRef<TicketSelection>(undefined);
  const [limitsFailed, setLimitsFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [cannotBorrow, setCannotBorrow] = useState<string>();
  // Set once when this Card's screen opens straight after its rip (the purchase leaves a one-time flag); it holds while the
  // ticket opens and closes, so the three choices are still there when the Player comes back.
  const [justRipped, setJustRipped] = useState(false);
  // false until the mark has been read: Sell and Borrow stay off for that first moment, whatever the list says
  const [markRead, setMarkRead] = useState(false);
  // A Card that came straight from the rip needs the server's word that its delivery is final before Sell or Borrow; a
  // Card opened any other way waits only while the server lists it as still arriving.
  const [rippedPurchase, setRippedPurchase] = useState<string>();
  // A Purchase too old for the wallet's list (50 Cards a page) is asked for by its id; once the server says it delivered
  // this Card for good, the tab stops asking about it.
  useEffect(() => {
    if (!rippedPurchase || purchases === undefined || purchases.some((p) => p.id === rippedPurchase)) return;
    let live = true;
    void fetch(`/api/purchases/${rippedPurchase}?network=${NETWORK}`, { cache: "no-store" })
      .then((res) => (res.ok ? res.json() : undefined))
      .then((body: { purchase?: PurchaseView } | undefined) => {
        const own = body?.purchase?.card;
        if (live && own?.address === reveal.card.address && own.final) setRippedPurchase(undefined);
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [rippedPurchase, purchases, reveal.card.address]);
  const arriving = !markRead || moneyMustWait(purchases, reveal.card.address, justRipped, rippedPurchase);
  useEffect(() => {
    const purchase = justRippedPurchase(sessionStorage, reveal.card.address, wallet?.address);
    // The Purchase is remembered for the life of the tab, not only for the first look: after a reload Sell and Borrow
    // still ask about that Purchase's own delivery.
    setRippedPurchase(purchase);
    if (takeJustRipped(sessionStorage, reveal.card.address, wallet?.address)) setJustRipped(true);
    setMarkRead(true);
  }, [reveal.card.address, wallet?.address]);
  // The wait after Place bet or Open trade: the run's real steps, then the result and the way on.
  const [wait, setWait] = useState<{
    state: WaitState;
    kind: BorrowKind;
    amount: string;
    walletName: string;
    plate: string;
    plateTone?: OutcomeTone;
    principal: bigint;
    owed: bigint;
    figures?: string[];
    /** A bet that was not placed after the Loan paid out: what placing it again needs. */
    retry?: Extract<BorrowOutcome, { betFailed: string }>["retry"];
    /** A Phoenix order that was refused after the Loan paid out: what placing it again needs. */
    retryTrade?: Extract<BorrowOutcome, { betFailed: string }>["retryTrade"];
    /** Ticket 77: a new split that was not opened after the Loan paid out to the wallet: what opening it again needs. */
    retrySeat?: Extract<BorrowOutcome, { betFailed: string }>["retrySeat"];
    /** A borrow that stopped with the Card in its Custody: the choice to run again from there. */
    again?: Parameters<typeof runBorrow>[0]["choice"];
    /** The terms moved since the ticket showed them: Continue opens the ticket again on terms read afresh. */
    newTerms?: boolean;
    /** A borrow and bet sent whose answer was lost (ticket 46): only the chain can say whether a Loan is open. */
    unconfirmed?: boolean;
  }>();
  /** Back from an unconfirmed borrow and bet: nothing is offered until the Card has been read again from the chain. */
  const [checkingChain, setCheckingChain] = useState(false);
  // The Card went into its Custody on this screen: it shows as deposited from then on, even when the read that would say so
  // fails, so a stopped borrow never falls back to Keep, Sell and Borrow.
  const [depositedHere, setDepositedHere] = useState(false);
  const inCustody = resume || depositedHere;
  // Stops a borrow that waits for Collector Crypt's fresh price: Back on the wait, or this screen closing.
  const stopRun = useRef<AbortController>(undefined);
  // One borrow at a time: Continue pressed twice, or racing the automatic retry, starts one run.
  const running = useRef(false);
  // Each borrow (and each bet again) has a number; leaving a wait that never settles moves it on, so the old run changes nothing.
  const borrowGen = useRef(0);
  useEffect(
    () => () => {
      borrowGen.current++;
      stopRun.current?.abort();
    },
    [],
  );
  const [error, setError] = useState<string>();
  const [sold, setSold] = useState<bigint>();
  const [soldReceipt, setSoldReceipt] = useState<Receipt>();
  const purchase = useReceipt(reveal.card.address, "purchase");
  // A bet whose own figures moved from the ones shown waits here for the Player's yes or no.
  const [confirm, setConfirm] = useState<{ figures: BetFigures; answer: (yes: boolean) => void }>();
  const [pack, setPack] = useState<Pack>();
  // Where the pull sits in its pack needs the pack's odds: the one this browser ripped the Card from, when known.
  useEffect(() => {
    const code = reveal.packType || packOf(reveal.card.address);
    if (!code) return;
    fetch("/api/packs")
      .then((r) => r.json() as Promise<{ packs?: Pack[] }>)
      .then((body) => setPack(rippedFrom(body.packs ?? [], code)))
      .catch(() => undefined);
  }, [reveal.packType, reveal.card.address]);
  useEffect(() => {
    readLimits().then(setLimits, () => setLimitsFailed(true));
  }, []);

  /** The ticket opens on the chain's own limits: when they could not be read yet, they are asked for again first. */
  const [readingTerms, setReadingTerms] = useState(false);
  const openTicket = async (choice?: TicketSelection, replace = false) => {
    if (!wallet) return openConnect();
    if (readingTerms) return;
    setError(undefined);
    if (!limits) {
      setReadingTerms(true);
      try {
        setLimits(await readLimits());
        setLimitsFailed(false);
      } catch {
        setLimitsFailed(true);
        setError(LIMITS_UNREAD);
        return;
      } finally {
        setReadingTerms(false);
      }
    }
    if (!replace) openedFromCard.current = inCustody ? "continue" : "borrow";
    const path = ticketPath(card, choice);
    if (replace) router.replace(path);
    else router.push(path);
  };
  // Only Continue on a deposited Card can resume its Loan. Pasting or reloading its ticket shows the Card.
  const rejectDeposit = !!selection && inCustody && openedFromCard.current !== "continue";
  useEffect(() => {
    if (rejectDeposit) router.replace(cardPath(card));
    if (!selection) openedFromCard.current = undefined;
    else if (openedFromCard.current && window.history.state?.ticketFrom !== card) {
      // Preserve the origin on this history entry across reload, so the arrow also leaves Forward intact.
      window.history.replaceState({ ...window.history.state, ticketFrom: card }, "");
    }
  }, [rejectDeposit, selection, router, card]);

  const returnToTicket = () => {
    if (!inCustody && previousChoice.current && !cannotBorrow) void openTicket(previousChoice.current, true);
  };

  const action = useActionRun();
  const finishSale = useRef<() => void>(undefined);
  /** Sell: the same wait as Borrow, with its two steps; the receipt takes over once the Card is sold. */
  const sell = () => {
    if (!wallet) return openConnect();
    let priceMoved = false;
    void action.begin({
      run: "sell",
      amount: formatUsdc(reveal.buyback),
      walletName: wallet.name,
      work: withConfirmedPayout(
        async (report) => {
          setError(undefined);
          try {
            const { signature } = await sellCard(watchApproval(wallet, report), card, reveal.buyback);
            saveReceipt(card, "sale", signature);
            recordSold(browserStore(), wallet.address, {
              card,
              name: reveal.card.name,
              imageUrl: reveal.card.imageUrl,
              at: Date.now(),
              signature,
            });
            return signature;
          } catch (e) {
            if (e instanceof SalePriceChanged) {
              priceMoved = true;
              throw new RunStopped(describeError(e));
            }
            throw e;
          }
        },
        async (signature, report) => {
          const refund = await readWalletPayout(signature, wallet.address);
          if (refund === undefined) return false;
          report.amount(formatUsdc(refund));
          recordSalePayout(browserStore(), wallet.address, card, signature, refund);
          finishSale.current = () => {
            setSoldReceipt(loadReceipt(card, "sale"));
            setSold(refund);
          };
          return true;
        },
      ),
      finish: () => finishSale.current?.(),
      // the button named a price Collector Crypt no longer offers: read the Card again so it names the new one
      back: () => {
        if (priceMoved) void onChanged();
      },
    });
  };
  /** The signature is back: the wallet is no longer being waited for, so Back is no longer offered. */
  const notApproving = () =>
    setWait((w) =>
      w && w.state.phase === "running" ? { ...w, state: { ...w.state, approving: false } } : w,
    );
  const step = (event: WaitEvent) => setWait((w) => (w ? { ...w, state: waitReduce(w.state, event) } : w));
  /** A bet whose terms are not the ones shown is put to the Player; the run waits for the answer. */
  const askBet: ConfirmBet = (figures) =>
    new Promise<boolean>((resolve) =>
      setConfirm({
        figures,
        answer: (yes) => {
          setConfirm(undefined);
          resolve(yes);
        },
      }),
    );

  /**
   * The bet again, for a Loan that paid out without one: the terms on offer now are always put to the Player first, since the
   * ones they accepted are gone (they said no to new ones, or the bet could not be placed).
   */
  const retryBet = async () => {
    const retry = wait?.retry;
    if (!wallet || !retry || busy) return;
    setBusy(true);
    const mine = ++borrowGen.current;
    const current = () => borrowGen.current === mine;
    setWait((w) => (w ? { ...w, state: { phase: "running", step: "place", approving: false } } : w));
    // The Loan the bet is for must still be open: left up past the Deadline, the Card may have been sold meanwhile, and a
    // bet placed then would be for a Loan that no longer exists.
    const loan = await fetchLoanForCard(address(card)).catch(() => undefined);
    if (loan?.state !== "drawn" || loan.loanNumber !== retry.loanNumber) {
      setBusy(false);
      onWaiting?.(false); // the Card's own read must be allowed to land: this hand-over is by a read
      void handOverToCard({
        navigate: () => router.replace(cardPath(card)),
        reload: async () => onChanged(),
        closeWait: () => setWait(undefined),
      });
      return;
    }
    const guarded = guardWallet(wallet, { approving: (on) => !on && current() && notApproving(), current });
    const placed = await runBet({
      wallet: guarded,
      card,
      loanNumber: retry.loanNumber,
      cardSeen: { name: reveal.card.name, imageUrl: reveal.card.imageUrl },
      pick: { ...retry.pick, accepted: undefined },
      title: retry.title,
      network: NETWORK === "mainnet" ? "mainnet" : "devnet",
      available: retry.pick.amount,
      onProgress: (p) => current() && step({ type: "progress", ...p }),
      confirm: askBet,
    });
    if (!current()) return;
    setBusy(false);
    if (placed.ok) {
      setWait((w) => (w ? { ...w, retry: undefined, figures: resultFigures({ bet: placed.bet }) } : w));
      step({ type: "done" });
      return;
    }
    saveBet({
      kind: "failed",
      card,
      loanNumber: retry.loanNumber,
      owner: wallet.address,
      message: placed.message,
    });
    step({ type: "failed", borrowed: true, message: placed.message });
  };

  /** Ticket 77: the wait on its last step, Take your seat, for long enough to be read before the split's page. */
  const showSeatStep = async (current: () => boolean) => {
    if (current()) step({ type: "progress", step: "place", approving: false });
    await new Promise((r) => setTimeout(r, SEAT_STEP_MS));
  };

  /** Ticket 77: the new split again, opened from the wallet the Loan paid out to. */
  const retrySeat = async () => {
    const open = wait?.retrySeat;
    if (!wallet || !open || busy) return;
    setBusy(true);
    const mine = ++borrowGen.current;
    const current = () => borrowGen.current === mine;
    setWait((w) => (w ? { ...w, state: { phase: "running", step: "place", approving: false } } : w));
    const outcome = await openBorrowedSeat({
      wallet: guardWallet(wallet, { approving: (on) => !on && current() && notApproving(), current }),
      open,
      onProgress: (p) => current() && step({ type: "progress", ...p }),
    });
    if (!current()) return;
    setBusy(false);
    if (outcome.ok && outcome.betFailed !== undefined) {
      setWait((w) => (w ? { ...w, retrySeat: outcome.retrySeat } : w));
      step({ type: "failed", borrowed: true, message: outcome.betFailed, words: outcome.words });
      return;
    }
    if (outcome.ok && outcome.seat) {
      await showSeatStep(current);
      if (current()) router.push(splitPath(outcome.seat));
      return;
    }
    setWait((w) => (w ? { ...w, retrySeat: undefined } : w));
    step({ type: "done" });
  };

  /** The Phoenix order again, for a Loan that paid out without it: the same Loan must still be open. */
  const retryTrade = async () => {
    const retry = wait?.retryTrade;
    if (!wallet || !retry || busy) return;
    setBusy(true);
    const mine = ++borrowGen.current;
    const current = () => borrowGen.current === mine;
    setWait((w) => (w ? { ...w, state: { phase: "running", step: "place", approving: false } } : w));
    const loan = await fetchLoanForCard(address(card)).catch(() => undefined);
    if (loan?.state !== "drawn" || loan.loanNumber !== retry.loanNumber) {
      setBusy(false);
      onWaiting?.(false);
      void handOverToCard({
        navigate: () => router.replace(cardPath(card)),
        reload: async () => onChanged(),
        closeWait: () => setWait(undefined),
      });
      return;
    }
    const outcome = await openPerpTrade({
      wallet: address(wallet.address),
      ref: { card: address(card), loanNumber: retry.loanNumber },
      choice: retry.choice,
      now: Date.now(),
      place: (order) =>
        placePhoenixTrade(order, {
          ...phoenixTradeDeps(
            guardWallet(wallet, { approving: (on) => !on && current() && notApproving(), current }),
          ),
          approving: (asked) => current() && step({ type: "progress", step: "place", approving: asked }),
        }),
      price: fetchMarketPrice,
    });
    if (!current()) return;
    setBusy(false);
    if ("trade" in outcome) {
      setWait((w) =>
        w ? { ...w, retryTrade: undefined, figures: resultFigures({ trade: outcome.trade }) } : w,
      );
      step({ type: "done" });
      return;
    }
    setWait((w) => (w ? { ...w, retryTrade: outcome.retryTrade } : w));
    step({ type: "failed", borrowed: true, message: outcome.betFailed });
  };

  // A run that stopped with the Card in its Custody leaves the ticket for the Card's screen, which offers Continue and
  // Return the Card: the words of every such stop name Continue.
  const landDeposited = async () => {
    if (inCustody) return;
    setDepositedHere(true);
    // the Card is in its Custody now: the screen says so at once, and the read behind it corrects anything else
    await Promise.resolve(onChanged()).catch(() => undefined);
  };

  /** `retried`: this run is the automatic retry after a spent price; a second refusal then waits for Continue. */
  const borrow = async (choice: Parameters<typeof runBorrow>[0]["choice"], retried = false) => {
    if (!wallet || !limits || running.current) return;
    running.current = true;
    if (selection) {
      previousChoice.current = selection;
      router.replace(cardPath(card));
    }
    const mine = ++borrowGen.current;
    try {
      await runOnce(wallet, limits, choice, retried, () => borrowGen.current === mine);
    } finally {
      if (borrowGen.current === mine) running.current = false;
    }
  };
  const runOnce = async (
    wallet: NonNullable<ReturnType<typeof useWallet>["wallet"]>,
    limits: LimitsRead,
    choice: Parameters<typeof runBorrow>[0]["choice"],
    retried: boolean,
    current: () => boolean,
  ) => {
    setBusy(true);
    setError(undefined);
    const amount = formatUsdc(choice.principal);
    const isBet = "pick" in choice;
    setWait({
      state: startWait(inCustody),
      kind: "seat" in choice ? "seat" : isBet || "pm" in choice ? "bet" : "trade",
      amount,
      walletName: wallet.name,
      plateTone:
        "pm" in choice
          ? outcomeTone(choice.pm.side)
          : isBet
            ? outcomeTone(choice.pick.outcomeLabel ?? choice.pick.option.label)
            : undefined,
      plate:
        "seat" in choice
          ? `${choice.label} · ${amount}`
          : "pm" in choice
            ? `${choice.pm.side.toUpperCase()} · ${amount}`
            : isBet
              ? `${choice.pick.outcomeLabel ?? choice.pick.option.label} · ${amount}`
              : `${choice.side === "long" ? "Long" : "Short"} ${choice.market} · ${choice.leverage}x · ${amount}`,
      principal: choice.principal,
      owed: choice.principal + feeFor(choice.principal, limits.limits.feeBps),
    });
    const stop = new AbortController();
    stopRun.current = stop;
    const outcome = await runBorrow({
      wallet: guardWallet(wallet, { approving: (on) => !on && current() && notApproving(), current }),
      limits,
      reveal,
      resume: inCustody,
      choice,
      onProgress: (p) => current() && step({ type: "progress", ...p }),
      confirmBet: askBet,
      signal: stop.signal,
      left: () => !current(),
    });
    // Left meanwhile (Back while the wallet never answered): this run's outcome belongs to no wait
    if (!current()) return;
    setBusy(false);
    if (!outcome.ok && outcome.stopped) {
      // Back while it waited for a fresh price: the wait is closed already
      if (outcome.deposited) await landDeposited();
      return;
    }
    if (outcome.ok && outcome.betFailed !== undefined) {
      setWait((w) =>
        w ? { ...w, retry: outcome.retry, retryTrade: outcome.retryTrade, retrySeat: outcome.retrySeat } : w,
      );
      step({ type: "failed", borrowed: true, message: outcome.betFailed, words: outcome.words });
      return;
    }
    if (!outcome.ok && outcome.cancelled) {
      returnToTicket();
      // The Player saw the bet's new terms and said no before anything was borrowed: back to the ticket as it was.
      setWait(undefined);
      return;
    }
    if (outcome.ok) {
      // ticket 77: the seat is taken; the wait stays on its last step long enough to be read, then goes on to its split's page
      // (its seats, later the Card), with no "Seat taken" screen in between
      if (outcome.seat) {
        await showSeatStep(current);
        if (current()) router.push(splitPath(outcome.seat));
        return;
      }
      setWait((w) => (w ? { ...w, figures: resultFigures(outcome) } : w));
      step({ type: "done" });
      return;
    }
    if (outcome.unconfirmed) {
      // it may have landed: never said to have failed, and nothing about the Card is assumed until it is read again
      setWait((w) => (w ? { ...w, unconfirmed: true } : w));
      step({
        type: "failed",
        borrowed: false,
        message: outcome.message,
        words: {
          line:
            "seat" in choice && "machine" in choice.seat
              ? "We could not confirm your borrow"
              : `We could not confirm your borrow and ${"seat" in choice ? "seat" : "bet"}`,
          hint: outcome.message,
        },
      });
      return;
    }
    const next = continueAfter(outcome);
    if (next === "run-again") setWait((w) => (w ? { ...w, again: choice } : w));
    if (next === "new-terms") {
      // the ticket's figures are stale: it closes, and opens again only on limits read afresh
      setWait((w) => (w ? { ...w, newTerms: true } : w));
      setLimits(undefined);
    }
    // one automatic retry per borrow: refused again, the price may keep running out (a clock far off), so Continue decides
    const freshPriceAt = retried ? undefined : outcome.freshPriceAt;
    step({ type: "failed", borrowed: false, message: outcome.message, freshPriceAt });
    if (outcome.cannotBorrow) setCannotBorrow(outcome.message);
    else setError(outcome.message);
    if (outcome.deposited) await landDeposited();
  };

  const giveBack = async () => {
    if (!wallet) return;
    setBusy(true);
    setError(undefined);
    try {
      const loan = await fetchLoanForCard(address(card));
      const signature = await reclaimUndrawn(wallet, address(card));
      if (loan) saveLoanReceipt(refOf(loan), "takeback", signature);
      await onChanged();
    } catch (e) {
      setError(describeError(e));
    } finally {
      setBusy(false);
    }
  };

  /** The Loan paid out: on to the live Card, with Repay or Give up when the Player chose one on the wait. */
  const goToCard = (then?: "repay" | "giveup") =>
    void handOverToLoan({
      navigate: () => router.replace(cardPath(card)),
      showLoan: () => onLoanOpen(then),
      closeWait: () => setWait(undefined),
    });
  // Card reads wait while Borrow runs and, after the Draw pays out, until the Player chooses a result action.
  const waiting = wait !== undefined && (wait.state.phase !== "failed" || wait.state.borrowed);
  // biome-ignore lint/correctness/useExhaustiveDependencies: reports each change of the wait, not each change of the callback
  useEffect(() => {
    onWaiting?.(waiting);
    return () => onWaiting?.(false);
  }, [waiting]);
  const waitButton = (action: WaitAction, w: NonNullable<typeof wait>) => {
    switch (action) {
      case "see-card":
        return { label: "See your Card", onClick: () => goToCard() };
      case "retry-bet":
        return { label: "Try the bet again", onClick: () => void retryBet() };
      case "retry-trade":
        return { label: "Try the trade again", onClick: () => void retryTrade() };
      case "retry-seat":
        return { label: "Open the split again", onClick: () => void retrySeat() };
      case "repay":
        return { label: `Repay with USDC (${formatOwed(w.owed)})`, onClick: () => goToCard("repay") };
      case "give-up":
        return { label: "Sell Card to repay", onClick: () => goToCard("giveup"), destructive: true };
      case "not-now":
        return { label: "Not now", onClick: () => goToCard(), link: true };
      case "continue":
        return {
          label: "Continue",
          onClick: () => {
            if (w.again) return void borrow(w.again);
            setWait(undefined);
            // the terms moved: the ticket opens again on fresh terms, on the same choice (a seat stays the seat)
            void openTicket(previousChoice.current);
          },
        };
      case "back":
        return {
          label: "Back",
          // while the wait counts down, Back is the quiet way out under it, not the screen's main button
          link: w.state.phase === "running",
          onClick: () => {
            stopRun.current?.abort();
            setWait(undefined);
            if (w.unconfirmed) {
              setCheckingChain(true);
              void onChanged();
              return;
            }
            if (w.state.phase === "failed") returnToTicket();
          },
        };
    }
  };
  const waitLayer = wait ? (
    <CardWait
      state={wait.state}
      kind={wait.kind}
      amount={wait.amount}
      walletName={wait.walletName}
      card={{ address: reveal.card.address, imageUrl: reveal.card.imageUrl, name: reveal.card.name }}
      plate={wait.plate}
      plateTone={wait.plateTone}
      figures={wait.figures}
      owedSplit={
        wait.state.phase === "failed" && wait.state.borrowed
          ? `${wait.amount} borrowed + ${formatOwed(wait.owed - wait.principal)} fee`
          : undefined
      }
      actions={waitActions(wait.state, {
        betRetry: wait.retry !== undefined,
        tradeRetry: wait.retryTrade !== undefined,
        seatRetry: wait.retrySeat !== undefined,
        canContinue: wait.again !== undefined || wait.newTerms === true,
      }).map((action) => waitButton(action, wait))}
      onLeave={() => {
        // the wallet never answered: the Player leaves; a late answer finds the run stopped. The screen lands on what is on chain:
        // past Secure the Card is in its Custody (Continue, Return the Card); at the bet, the Loan has paid out (the Loan).
        const at = wait.state.phase === "running" ? wait.state.step : "secure";
        borrowGen.current++;
        stopRun.current?.abort();
        running.current = false;
        setBusy(false);
        setWait(undefined);
        if (at === "place") goToCard();
        else if (at === "borrow") void landDeposited();
        else returnToTicket();
      }}
      onFreshPrice={
        wait.again ? () => void borrow(wait.again as NonNullable<typeof wait.again>, true) : undefined
      }
    />
  ) : null;

  if (sold !== undefined) {
    return (
      <SoldView
        card={reveal.card.address}
        name={reveal.card.name}
        imageUrl={reveal.card.imageUrl}
        received={sold}
        receipt={soldReceipt}
      />
    );
  }

  if (wait)
    return (
      <>
        {waitLayer}
        <BetConfirm confirm={confirm} />
      </>
    );
  if (checkingChain) return <CardScreenSkeleton label="Checking your borrow and bet with Solana" />;
  if (selection && !rejectDeposit) {
    if (!limits || (!inCustody && arriving) || checkingTicket)
      return (
        <main className="screen" aria-live="polite">
          {limitsFailed ? (
            <>
              <p>{LIMITS_UNREAD}</p>
              <Button onClick={() => void openTicket(selection, true)}>Try again</Button>
            </>
          ) : (
            <p>Opening the Borrow ticket…</p>
          )}
        </main>
      );
    const back = () => {
      setError(undefined);
      if (window.history.state?.ticketFrom === card) router.back();
      else router.replace(cardPath(card));
    };
    if (selection.tab === "seat") {
      return (
        <SeatTicket
          reveal={reveal}
          limits={limits.limits}
          seat={selection}
          busy={busy}
          error={error}
          cannotBorrow={cannotBorrow}
          onBorrow={borrow}
          onBack={back}
          pressedAt={pressedAt}
          onPressUsed={onPressUsed}
        />
      );
    }
    return (
      <TradeTicket
        reveal={reveal}
        limits={limits.limits}
        busy={busy}
        error={error}
        cannotBorrow={cannotBorrow}
        selection={selection}
        onSelect={select}
        onBorrow={borrow}
        onBack={back}
      />
    );
  }

  if (inCustody) {
    const message = error ?? cannotBorrow;
    return (
      <main className="screen">
        <Stage badge={<Badge label="Buyback Price" amount={formatUsdc(reveal.buyback)} />}>
          <CardImage card={reveal.card.address} url={reveal.card.imageUrl} name={reveal.card.name} />
        </Stage>
        <div className="below">
          <h1 className="title">Card deposited</h1>
          <p className="subtitle">
            Your Card is in its Custody and nothing is owed. You can take it back at any time.
          </p>
        </div>
        <div className="actions">
          {message ? (
            <p className="error" role="alert">
              {message}
            </p>
          ) : null}
          <Button variant="primary" disabled={busy} onClick={() => void openTicket()}>
            Continue
          </Button>
          <Button disabled={busy} onClick={giveBack}>
            {busy ? "Returning your Card" : "Return the Card"}
          </Button>
        </div>
      </main>
    );
  }

  const borrowRefusal =
    cannotBorrow ??
    (borrowable ? undefined : "This Card cannot be borrowed against. You can still sell it back.");
  return (
    <>
      <ActionWait action={action} card={reveal.card} />
      <OwnedScreen
        reveal={reveal}
        receipt={purchase}
        pack={pack}
        selling={busy || action.wait !== undefined}
        error={error}
        canAct={wallet !== undefined && !arriving}
        onSell={sell}
        onKeep={() => router.push(CARDS)}
        justRipped={justRipped}
        onBorrow={borrowRefusal === undefined ? () => void openTicket() : undefined}
        borrowRefusal={borrowRefusal}
        bets={bets}
      />
    </>
  );
}

/** Shown when the Config's limits cannot be read: the ticket never opens on figures that are not the chain's. */
const LIMITS_UNREAD = "We could not read the loan's terms from the Solana network. Try again in a moment.";

/** The result's figures in plain text: a trade's entry and liquidation, a bet's payout (and that it waits to fill). */
function resultFigures(outcome: { trade?: SimulatedTrade; bet?: StoredBet }): string[] {
  if (outcome.trade?.entryPrice !== undefined) return perpResultLines(outcome.trade);
  const b = outcome.bet;
  if (!b || b.kind === "failed") return [];
  const pays = b.kind === "order" ? b.contractsMicro : b.bet.contractsMicro;
  const waiting = b.kind === "stand-in" && b.bet.fillsAt > BigInt(Math.floor(Date.now() / 1000));
  return [
    ...(pays ? [paysLine(b.label, formatUsdc(pays))] : []),
    ...(waiting ? ["Waiting for the order to fill"] : []),
    ...(b.kind === "stand-in" ? [SIMULATED_RESULT_LINE] : []),
  ];
}
