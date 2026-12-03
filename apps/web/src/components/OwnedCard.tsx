"use client";

import { drawFee } from "@kasor/sdk";
import { address } from "@solana/kit";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useEffectEvent, useRef, useState } from "react";
import { type BorrowOutcome, continueAfter, openBorrowedSeat, runBorrow } from "@/lib/borrowRun";
import { packOf } from "@/lib/cardData";
import { type LimitsRead, readLimits } from "@/lib/chain";
import { readWalletPayout } from "@/lib/claim";
import { NETWORK } from "@/lib/config";
import { reclaimUndrawn } from "@/lib/exits";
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
  pressedAt?: bigint;
  onPressUsed?: () => void;
  checkingTicket?: boolean;
  bets?: React.ReactNode;
  resume: boolean;
  borrowable: boolean;
  onChanged: () => void | Promise<void>;
  onLoanOpen: (then?: "repay" | "giveup") => void;
  onWaiting?: (waiting: boolean) => void;
}) {
  const { wallet, openConnect } = useWallet();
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
  const [justRipped, setJustRipped] = useState(false);
  const [markRead, setMarkRead] = useState(false);
  const [rippedPurchase, setRippedPurchase] = useState<string>();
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
    setRippedPurchase(purchase);
    if (takeJustRipped(sessionStorage, reveal.card.address, wallet?.address)) setJustRipped(true);
    setMarkRead(true);
  }, [reveal.card.address, wallet?.address]);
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
    retry?: Extract<BorrowOutcome, { betFailed: string }>["retry"];
    retryTrade?: Extract<BorrowOutcome, { betFailed: string }>["retryTrade"];
    retrySeat?: Extract<BorrowOutcome, { betFailed: string }>["retrySeat"];
    again?: Parameters<typeof runBorrow>[0]["choice"];
    newTerms?: boolean;
    unconfirmed?: boolean;
  }>();
  const [checkingChain, setCheckingChain] = useState(false);
  const [depositedHere, setDepositedHere] = useState(false);
  const inCustody = resume || depositedHere;
  const stopRun = useRef<AbortController>(undefined);
  const running = useRef(false);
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
  const [confirm, setConfirm] = useState<{ figures: BetFigures; answer: (yes: boolean) => void }>();
  const [pack, setPack] = useState<Pack>();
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
  const rejectDeposit = !!selection && inCustody && openedFromCard.current !== "continue";
  useEffect(() => {
    if (rejectDeposit) router.replace(cardPath(card));
    if (!selection) openedFromCard.current = undefined;
    else if (openedFromCard.current && window.history.state?.ticketFrom !== card) {
      window.history.replaceState({ ...window.history.state, ticketFrom: card }, "");
    }
  }, [rejectDeposit, selection, router, card]);

  const returnToTicket = () => {
    if (!inCustody && previousChoice.current && !cannotBorrow) void openTicket(previousChoice.current, true);
  };

  const action = useActionRun();
  const finishSale = useRef<() => void>(undefined);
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
      back: () => {
        if (priceMoved) void onChanged();
      },
    });
  };
  const notApproving = () =>
    setWait((w) =>
      w && w.state.phase === "running" ? { ...w, state: { ...w.state, approving: false } } : w,
    );
  const step = (event: WaitEvent) => setWait((w) => (w ? { ...w, state: waitReduce(w.state, event) } : w));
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

  const retryBet = async () => {
    const retry = wait?.retry;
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

  const showSeatStep = async (current: () => boolean) => {
    if (current()) step({ type: "progress", step: "place", approving: false });
    await new Promise((r) => setTimeout(r, SEAT_STEP_MS));
  };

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

  const landDeposited = async () => {
    if (inCustody) return;
    setDepositedHere(true);
    await Promise.resolve(onChanged()).catch(() => undefined);
  };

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
    setWait({
      state: startWait(inCustody),
      kind:
        choice.kind === "seat" || choice.kind === "newSplit"
          ? "seat"
          : choice.kind === "perps"
            ? "trade"
            : "bet",
      amount,
      walletName: wallet.name,
      plateTone:
        choice.kind === "pm"
          ? outcomeTone(choice.pm.side)
          : choice.kind === "predict"
            ? outcomeTone(choice.pick.outcomeLabel ?? choice.pick.option.label)
            : undefined,
      plate:
        choice.kind === "seat" || choice.kind === "newSplit"
          ? `${choice.label} · ${amount}`
          : choice.kind === "pm"
            ? `${choice.pm.side.toUpperCase()} · ${amount}`
            : choice.kind === "predict"
              ? `${choice.pick.outcomeLabel ?? choice.pick.option.label} · ${amount}`
              : `${choice.side === "long" ? "Long" : "Short"} ${choice.market} · ${choice.leverage}x · ${amount}`,
      principal: choice.principal,
      owed: choice.principal + drawFee(choice.principal, limits.limits.feeBps),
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
    if (!current()) return;
    setBusy(false);
    if (!outcome.ok && outcome.stopped) {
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
      setWait(undefined);
      return;
    }
    if (outcome.ok) {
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
      setWait((w) => (w ? { ...w, unconfirmed: true } : w));
      step({
        type: "failed",
        borrowed: false,
        message: outcome.message,
        words: {
          line:
            choice.kind === "newSplit"
              ? "We could not confirm your borrow"
              : `We could not confirm your borrow and ${choice.kind === "seat" ? "seat" : "bet"}`,
          hint: outcome.message,
        },
      });
      return;
    }
    const next = continueAfter(outcome);
    if (next === "run-again") setWait((w) => (w ? { ...w, again: choice } : w));
    if (next === "new-terms") {
      setWait((w) => (w ? { ...w, newTerms: true } : w));
      setLimits(undefined);
    }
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

  const goToCard = (then?: "repay" | "giveup") =>
    void handOverToLoan({
      navigate: () => router.replace(cardPath(card)),
      showLoan: () => onLoanOpen(then),
      closeWait: () => setWait(undefined),
    });
  const waiting = wait !== undefined && (wait.state.phase !== "failed" || wait.state.borrowed);
  const reportWaiting = useEffectEvent((isWaiting: boolean) => onWaiting?.(isWaiting));
  useEffect(() => {
    reportWaiting(waiting);
    return () => reportWaiting(false);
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
        return { label: `Repay (${formatOwed(w.owed)})`, onClick: () => goToCard("repay") };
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
            void openTicket(previousChoice.current);
          },
        };
      case "back":
        return {
          label: "Back",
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

const LIMITS_UNREAD = "We could not read the loan's terms from the Solana network. Try again in a moment.";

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
