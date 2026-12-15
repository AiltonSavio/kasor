"use client";

import { address } from "@solana/kit";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { lazy, Suspense, useCallback, useEffect, useEffectEvent, useRef, useState } from "react";
import { BORROWING_UNAVAILABLE } from "@/lib/borrowSession/run";
import { packOf } from "@/lib/cardData";
import type { LimitsRead } from "@/lib/chain";
import { readWalletPayout } from "@/lib/claimRead";
import { NETWORK } from "@/lib/config";
import { cardLoanRead } from "@/lib/data/cards";
import { SHOWN_FOR, walletChanged } from "@/lib/data/client";
import { borrowingAvailableRead, loanLimitsRead } from "@/lib/data/limits";
import { usePackList } from "@/lib/data/packs";
import { askOtherTabsToReadPurchases, usePurchases } from "@/lib/data/purchases";
import { describeError, SalePriceChanged } from "@/lib/errorWords";
import type { Reveal } from "@/lib/flow";
import { browserStore, recordSalePayout, recordSold } from "@/lib/history";
import { justRippedPurchase, takeJustRipped } from "@/lib/justRipped";
import { keepRipped } from "@/lib/keepRipped";
import { withKeptPull } from "@/lib/keptPull";
import type { Lending } from "@/lib/lendingOn";
import { refOf } from "@/lib/loanRef";
import { formatUsdc } from "@/lib/money";
import { borrowUses, offeredSelection } from "@/lib/offers";
import { ownedCardScreen, scrollKeyOf } from "@/lib/ownedCardScreen";
import { rippedFrom } from "@/lib/packSelection";
import type { PurchaseView } from "@/lib/purchaseView";
import { moneyMustWait } from "@/lib/purchaseWords";
import { loadReceipt, type Receipt, saveLoanReceipt, saveReceipt } from "@/lib/receipts";
import { CARDS, cardPath, splitPath } from "@/lib/routes";
import { useScrollTopOnChange } from "@/lib/scrollTop";
import { defaultPerps, type TicketSelection, ticketPath } from "@/lib/ticketAddress";
import type { TicketChoice } from "@/lib/ticketChoice";
import { handOverToCard, handOverToLoan } from "@/lib/wait";
import { ActionWait } from "./ActionWait";
import { Button } from "./Button";
import { type BorrowView, borrowWords, isWaiting } from "./borrowWords";
import { HeldCard } from "./HeldCard";
import { CardWait } from "./LazyCardWait";
import { OwnedScreen } from "./OwnedScreen";
import { ScreenUnderWait } from "./ScreenUnderWait";
import { CardScreenSkeleton } from "./Skeletons";
import { TicketSkeleton } from "./TicketSkeleton";
import type { CheckoutBar } from "./tokens/CardCheckout";
import type { CardOriginView } from "./tokens/useCardOrigin";
import { RunStopped, useActionRun, watchApproval, withConfirmedPayout } from "./useActionRun";
import { useBorrowSession } from "./useBorrowSession";
import { useHidden } from "./useHidden";
import { useReceipt } from "./useReceipt";
import { useSecondTick } from "./useSecondTick";
import { useWallet } from "./WalletContext";

// Drawn only after the Player opens a ticket or confirms a bet, so a Card opens without their code.
const TradeTicket = lazy(() => import("./TradeTicket").then((m) => ({ default: m.TradeTicket })));
const SeatTicket = lazy(() => import("./SeatTicket").then((m) => ({ default: m.SeatTicket })));
const BetConfirm = lazy(() => import("./BetConfirm").then((m) => ({ default: m.BetConfirm })));
const SoldCard = lazy(() => import("./SoldCard").then((m) => ({ default: m.SoldCard })));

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
  checkout,
  lending,
  origin,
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
  /** The token checkout the Card was bought through, while it waits for her choice. */
  checkout?: CheckoutBar;
  /** Whether Borrow and Rip again are on this Card's screen, as `lendingOn` decided for it. */
  lending: Lending;
  /** Where the Card was bought: the token page it links back to and its worth there. */
  origin: Pick<CardOriginView, "token" | "worth" | "destination">;
}) {
  const { wallet, openConnect } = useWallet();
  const { purchases } = usePurchases(wallet?.address);

  const router = useRouter();
  const client = useQueryClient();
  const terms = useQuery(loanLimitsRead());
  // Terms the ticket showed that no longer hold count as unread until Continue reads them again.
  const [termsStale, setTermsStale] = useState(false);
  const limits = termsStale ? undefined : terms.data;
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
  const limitsFailed = terms.isError && !limits;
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
    if (termsMoved) setTermsStale(true);
  }, [termsMoved]);
  const [checkingChain, setCheckingChain] = useState(false);
  // The wait stays on screen while the Player is handed over to a split or to a Card being read again.
  const [held, setHeld] = useState<BorrowView>();
  const [error, setError] = useState<string>();
  const [sold, setSold] = useState<bigint>();
  const [soldReceipt, setSoldReceipt] = useState<Receipt>();
  const purchase = useReceipt(reveal.card.address, "purchase");
  const packList = usePackList().packs;
  const pack = packList && rippedFrom(packList, reveal.packType || packOf(reveal.card.address));

  const [readingTerms, setReadingTerms] = useState(false);
  const hidden = useHidden();
  const borrowingOff =
    useQuery({
      ...borrowingAvailableRead(),
      staleTime: SHOWN_FOR.yours,
      refetchInterval: SHOWN_FOR.yoursInBackground,
    }).data === false;
  const openTicket = async (choice?: TicketSelection, replace = false) => {
    if (!wallet) return openConnect();
    if (readingTerms) return;
    setError(undefined);
    if (!limits) {
      setReadingTerms(true);
      try {
        await client.fetchQuery({ ...loanLimitsRead(), staleTime: 0 });
        setTermsStale(false);
      } catch {
        setError(LIMITS_UNREAD);
        return;
      } finally {
        setReadingTerms(false);
      }
    }
    if (!replace) openedFromCard.current = inCustody ? "continue" : "borrow";
    const path = ticketPath(card, offeredSelection(choice ?? defaultPerps, hidden));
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
            const { sellCard } = await import("@/lib/flow");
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
      const loan = (await client.fetchQuery({ ...cardLoanRead(card), staleTime: 0 })) ?? undefined;
      const { reclaimUndrawn } = await import("@/lib/exits");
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
      case "ripped":
        if (wallet) {
          keepRipped(to.ripped, wallet.address);
          // The seller confirmed this payment, not this page: the wallet's reads, here and in other tabs, go again.
          void walletChanged(client, wallet.address);
          askOtherTabsToReadPurchases(wallet.address);
        }
        setHeld(last);
        router.push(cardPath(to.ripped.card.address));
        void onChanged();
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

  const screen = ownedCardScreen({
    sold: sold !== undefined,
    waiting: view !== undefined,
    checkingChain,
    ticket: !!selection && !rejectDeposit,
    held: inCustody,
  });
  useScrollTopOnChange(scrollKeyOf(screen));

  if (screen === "sold") {
    return (
      <Suspense fallback={<CardScreenSkeleton label="Opening your Card" />}>
        <SoldCard
          card={reveal.card.address}
          name={reveal.card.name}
          imageUrl={reveal.card.imageUrl}
          received={sold}
          signature={soldReceipt?.signature}
        />
      </Suspense>
    );
  }

  const ticketBusy = busy || waiting || borrowing.at === "reading";
  const ticketOf = (shown: TicketSelection, terms: LimitsRead, back: () => void = () => undefined) => (
    <Suspense fallback={<TicketSkeleton reveal={reveal} selection={shown} />}>
      {shown.tab === "seat" ? (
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
          ripAgain={lending.ripAgain}
          reveal={reveal}
          limits={terms.limits}
          busy={ticketBusy}
          error={error}
          cannotBorrow={cannotBorrow}
          selection={shown}
          onSelect={select}
          onBorrow={borrow}
          onBack={back}
          pressedAt={pressedAt}
          onPressUsed={onPressUsed}
        />
      )}
    </Suspense>
  );

  // The ticket alone and the ticket under the wait share one shape, so the wait fades in over the ticket as it stood.
  if (screen === "wait")
    return (
      <ScreenUnderWait
        wait={
          <>
            {waitLayer}
            <Suspense fallback={null}>
              <BetConfirm
                confirm={
                  borrowing.at === "asking"
                    ? {
                        figures: borrowing.figures,
                        answer: (yes: boolean) => session.act(yes ? "yes" : "no"),
                      }
                    : undefined
                }
              />
            </Suspense>
          </>
        }
      >
        {underWait && limits && isWaiting(borrowing) ? ticketOf(underWait, limits) : null}
      </ScreenUnderWait>
    );
  if (screen === "checking")
    return (
      <CardScreenSkeleton
        label={`Checking your borrow${hidden.includes("predictions") ? "" : " and bet"} with Solana`}
      />
    );
  if (screen === "ticket" && selection) {
    if (!limits || (!inCustody && arriving) || checkingTicket)
      return limitsFailed ? (
        <main className="screen" aria-live="polite">
          <p>{LIMITS_UNREAD}</p>
          <Button onClick={() => void openTicket(selection, true)}>Try again</Button>
        </main>
      ) : (
        <TicketSkeleton reveal={reveal} selection={selection} />
      );
    return (
      <ScreenUnderWait wait={null}>
        {ticketOf(selection, limits, () => {
          setError(undefined);
          if (window.history.state?.ticketFrom === card) router.back();
          else router.replace(cardPath(card));
        })}
      </ScreenUnderWait>
    );
  }

  if (screen === "held")
    return (
      <HeldCard
        reveal={reveal}
        busy={busy}
        message={
          error ??
          cannotBorrow ??
          (borrowingOff ? "Borrowing is unavailable. You can take your Card back." : undefined)
        }
        onBorrow={borrowingOff ? undefined : () => void openTicket()}
        onTakeBack={giveBack}
      />
    );

  const borrowRefusal =
    cannotBorrow ??
    (borrowingOff ? BORROWING_UNAVAILABLE : undefined) ??
    (borrowable ? undefined : "This Card cannot be borrowed against. You can still sell it back.");
  return (
    <ActionWait action={action} card={reveal.card}>
      <OwnedScreen
        reveal={withKeptPull(reveal, purchases)}
        receipt={purchase}
        pack={pack}
        selling={busy || action.wait !== undefined}
        error={error}
        canAct={wallet !== undefined && !arriving}
        onSell={sell}
        onKeep={() => router.push(CARDS)}
        justRipped={justRipped}
        lending={lending}
        origin={origin}
        onBorrow={
          borrowRefusal === undefined
            ? // Borrowing keeps the Card: the checkout is told first, so it no longer waits on a choice.
              () =>
                void (checkout ? checkout.keepFirst() : Promise.resolve(true)).then((go) => {
                  if (go) void openTicket();
                })
            : undefined
        }
        borrowRefusal={borrowRefusal}
        borrowFor={borrowUses(hidden, lending.ripAgain)}
        bets={bets}
        checkout={checkout}
      />
    </ActionWait>
  );
}

const LIMITS_UNREAD = "We could not read the loan's terms from the Solana network. Try again in a moment.";
