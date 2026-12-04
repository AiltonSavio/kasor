"use client";

import { address } from "@solana/kit";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useEffectEvent, useRef, useState } from "react";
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
import { formatUsdc } from "@/lib/money";
import { rippedFrom } from "@/lib/packSelection";
import type { Pack } from "@/lib/packs";
import type { PurchaseView } from "@/lib/purchaseView";
import { moneyMustWait } from "@/lib/purchaseWords";
import { loadReceipt, type Receipt, saveLoanReceipt, saveReceipt } from "@/lib/receipts";
import { CARDS, cardPath, splitPath } from "@/lib/routes";
import { type TicketSelection, ticketPath } from "@/lib/ticketAddress";
import type { TicketChoice } from "@/lib/ticketChoice";
import { usePurchases } from "@/lib/usePurchases";
import { handOverToCard, handOverToLoan } from "@/lib/wait";
import { ActionWait } from "./ActionWait";
import { Badge } from "./Badge";
import { BetConfirm } from "./BetConfirm";
import { Button } from "./Button";
import { type BorrowView, borrowWords, isWaiting } from "./borrowWords";
import { CardImage } from "./CardImage";
import { CardWait, useSecondTick } from "./CardWait";
import { OwnedScreen } from "./OwnedScreen";
import { SeatTicket } from "./SeatTicket";
import { CardScreenSkeleton } from "./Skeletons";
import { SoldView } from "./SoldView";
import { Stage } from "./Stage";
import { TicketSkeleton } from "./TicketSkeleton";
import { TradeTicket } from "./TradeTicket";
import { RunStopped, useActionRun, watchApproval, withConfirmedPayout } from "./useActionRun";
import { useBorrowSession } from "./useBorrowSession";
import { useReceipt } from "./useReceipt";
import { useWallet } from "./WalletContext";

export function OwnedCard({
  reveal,
  selection,
  pressedAt,
  onPressUsed,
  checkingTicket,
  borrowable,
  depositedWhenOpened = false,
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
  borrowable: boolean;
  /** Whether the Card was in its Custody when the screen read it: shown until the Borrow session has read the Loan. */
  depositedWhenOpened?: boolean;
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
  /** The ticket the Borrow was pressed on: it stays under the wait, which fades in over it. */
  const [underWait, setUnderWait] = useState<TicketSelection>();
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
  const session = useBorrowSession(reveal.card.address, wallet);
  const borrowing = session.state;
  // Until the session has read the Loan, the screen goes by the read that opened it.
  const inCustody =
    borrowing.at === "idle" || borrowing.at === "gone"
      ? borrowing.deposited
      : borrowing.at === "reading" && depositedWhenOpened;
  const termsMoved = borrowing.at === "stopped" && borrowing.why === "new-terms";
  useEffect(() => {
    // The terms the ticket showed no longer hold: the next ticket reads them again.
    if (termsMoved) setLimits(undefined);
  }, [termsMoved]);
  const [checkingChain, setCheckingChain] = useState(false);
  // The wait stays on screen while the Player is handed over to a split or to a Card being read again.
  const [held, setHeld] = useState<BorrowView>();
  const [error, setError] = useState<string>();
  const [sold, setSold] = useState<bigint>();
  const [soldReceipt, setSoldReceipt] = useState<Receipt>();
  const purchase = useReceipt(reveal.card.address, "purchase");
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
  const borrow = (choice: TicketChoice) => {
    if (!wallet || !limits || isWaiting(borrowing)) return;
    if (selection) {
      previousChoice.current = selection;
      setUnderWait(selection);
      router.replace(cardPath(card));
    }
    setError(undefined);
    session.act({ borrow: choice, limits, reveal });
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
      session.refresh();
    } catch (e) {
      setError(describeError(e));
    } finally {
      setBusy(false);
    }
  };

  const land = useEffectEvent(async (gone: Extract<typeof borrowing, { at: "gone" }>, last?: BorrowView) => {
    const { to, note } = gone;
    if (note) (note.cannotBorrow ? setCannotBorrow : setError)(note.message);
    switch (to.to) {
      case "ticket":
        if (to.freshTerms) void openTicket(previousChoice.current);
        else if (previousChoice.current && !note?.cannotBorrow) void openTicket(previousChoice.current, true);
        return;
      case "loan":
        await handOverToLoan({
          navigate: () => router.replace(cardPath(card)),
          showLoan: () => onLoanOpen(to.exit),
          closeWait: () => setHeld(undefined),
        });
        return;
      case "split":
        setHeld(last);
        router.push(splitPath(to.split));
        return;
      case "card":
        if (to.recheck) {
          setCheckingChain(true);
          void onChanged();
        } else if (to.reload) {
          setHeld(last);
          await handOverToCard({
            navigate: () => router.replace(cardPath(card)),
            reload: async () => onChanged(),
            closeWait: () => setHeld(undefined),
          });
        } else if (gone.deposited) {
          await Promise.resolve(onChanged()).catch(() => undefined);
        }
    }
  });
  const shownBefore = useRef<BorrowView>(undefined);
  useEffect(() => {
    if (borrowing.at !== "gone") return;
    setUnderWait(undefined);
    void land(borrowing, shownBefore.current);
  }, [borrowing]);

  const ticking =
    (borrowing.at === "running" || borrowing.at === "stopped") && borrowing.freshPriceAt !== undefined;
  const tick = useSecondTick(ticking);
  const now = ticking ? tick : Date.now();
  const view = isWaiting(borrowing) ? borrowWords(borrowing, { walletName: wallet?.name ?? "", now }) : held;
  useEffect(() => {
    if (isWaiting(borrowing)) shownBefore.current = view;
  });
  const waiting =
    held !== undefined ||
    borrowing.at === "running" ||
    borrowing.at === "asking" ||
    borrowing.at === "done" ||
    (borrowing.at === "stopped" && borrowing.borrowed);
  const reportWaiting = useEffectEvent((isWaiting: boolean) => onWaiting?.(isWaiting));
  useEffect(() => {
    reportWaiting(waiting);
    return () => reportWaiting(false);
  }, [waiting]);
  const waitLayer = view ? (
    <CardWait
      borrow={view}
      card={{ address: reveal.card.address, imageUrl: reveal.card.imageUrl, name: reveal.card.name }}
      actions={view.buttons.map(({ move, ...button }) => ({ ...button, onClick: () => session.act(move) }))}
      onLeave={() => session.act("leave")}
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

  const ticketBusy = busy || waiting || borrowing.at === "reading";
  const ticketOf = (shown: TicketSelection, terms: LimitsRead, back: () => void = () => undefined) =>
    shown.tab === "seat" ? (
      <SeatTicket
        reveal={reveal}
        limits={terms.limits}
        seat={shown}
        busy={ticketBusy}
        error={error}
        cannotBorrow={cannotBorrow}
        onBorrow={borrow}
        onBack={back}
        pressedAt={pressedAt}
        onPressUsed={onPressUsed}
      />
    ) : (
      <TradeTicket
        reveal={reveal}
        limits={terms.limits}
        busy={ticketBusy}
        error={error}
        cannotBorrow={cannotBorrow}
        selection={shown}
        onSelect={select}
        onBorrow={borrow}
        onBack={back}
      />
    );

  // One shape for the ticket alone and for the ticket under the wait, so the wait fades in over the ticket as it stood.
  const withTicket = (shown: React.ReactNode, wait: React.ReactNode) => (
    <>
      {wait}
      <div className="ticket-under" inert={wait !== null}>
        {shown}
      </div>
    </>
  );

  if (view)
    return withTicket(
      underWait && limits && isWaiting(borrowing) ? ticketOf(underWait, limits) : null,
      <>
        {waitLayer}
        <BetConfirm
          confirm={
            borrowing.at === "asking"
              ? { figures: borrowing.figures, answer: (yes: boolean) => session.act(yes ? "yes" : "no") }
              : undefined
          }
        />
      </>,
    );
  if (checkingChain) return <CardScreenSkeleton label="Checking your borrow and bet with Solana" />;
  if (selection && !rejectDeposit) {
    if (!limits || (!inCustody && arriving) || checkingTicket)
      return limitsFailed ? (
        <main className="screen" aria-live="polite">
          <p>{LIMITS_UNREAD}</p>
          <Button onClick={() => void openTicket(selection, true)}>Try again</Button>
        </main>
      ) : (
        <TicketSkeleton reveal={reveal} />
      );
    return withTicket(
      ticketOf(selection, limits, () => {
        setError(undefined);
        if (window.history.state?.ticketFrom === card) router.back();
        else router.replace(cardPath(card));
      }),
      null,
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
