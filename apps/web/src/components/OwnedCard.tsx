"use client";

import { address } from "@solana/kit";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { feeFor } from "@/lib/borrow";
import { type BorrowOutcome, runBorrow } from "@/lib/borrowRun";
import { packOf } from "@/lib/cardData";
import { type LimitsRead, readLimits } from "@/lib/chain";
import { NETWORK } from "@/lib/config";
import { describeError, type Reveal, SalePriceChanged, sellCard } from "@/lib/flow";
import { browserStore, recordSold } from "@/lib/history";
import { takeJustRipped } from "@/lib/justRipped";
import { refOf } from "@/lib/loanRef";
import { fetchLoanForCard } from "@/lib/loans";
import { formatOwed, formatUsdc } from "@/lib/money";
import { rippedFrom } from "@/lib/packSelection";
import type { Pack } from "@/lib/packs";
import { paysLine } from "@/lib/predict/question";
import type { StoredBet } from "@/lib/predict/store";
import { type BetFigures, type ConfirmBet, runBet, saveBet } from "@/lib/predictRun";
import { loadReceipt, type Receipt, saveLoanReceipt, saveReceipt } from "@/lib/receipts";
import { CARDS, cardPath } from "@/lib/routes";
import { SIMULATED_RESULT_LINE } from "@/lib/simulated";
import { liquidationPriceOf, type SimulatedTrade } from "@/lib/trade";
import { reclaimUndrawn } from "@/lib/txs";
import { handOverToCard, startWait, type WaitEvent, type WaitState, waitReduce } from "@/lib/wait";
import { Badge } from "./Badge";
import { BetConfirm } from "./BetConfirm";
import { CardImage } from "./CardImage";
import { CardWait } from "./CardWait";
import { OwnedScreen } from "./OwnedScreen";
import { SoldView } from "./SoldView";
import { Stage } from "./Stage";
import { TradeTicket } from "./TradeTicket";
import { useReceipt } from "./useReceipt";
import { useWallet } from "./WalletContext";

/**
 * A Card the Player holds, or has deposited without drawing: its slab, Buyback Price, Sell and Borrow and trade. The
 * borrow sheet opens over it; a successful Draw moves to the same address, which then shows the Loan.
 */
export function OwnedCard({
  reveal,
  resume,
  borrowable,
  onChanged,
  bets,
}: {
  reveal: Reveal;
  /** The bets placed with this Card on Loans that are now closed, each with the way to its own screen. */
  bets?: React.ReactNode;
  resume: boolean;
  /** False for a Card the program cannot hold: it can be sold back but not borrowed against. */
  borrowable: boolean;
  /** Read the Card again; resolves once its screen shows what it read. */
  onChanged: () => void | Promise<void>;
}) {
  const { wallet, openConnect } = useWallet();
  const router = useRouter();
  const [limits, setLimits] = useState<LimitsRead>();
  const [sheet, setSheet] = useState(false);
  const [busy, setBusy] = useState(false);
  const [cannotBorrow, setCannotBorrow] = useState<string>();
  // Set once when this Card's screen opens straight after its rip (the purchase leaves a one-time flag); it holds while the
  // ticket opens and closes, so the three choices are still there when the Player comes back.
  const [justRipped, setJustRipped] = useState(false);
  useEffect(() => {
    if (takeJustRipped(sessionStorage, reveal.card.address)) setJustRipped(true);
  }, [reveal.card.address]);
  // The wait after Place bet or Open trade: the run's real steps, then the result and the way on.
  const [wait, setWait] = useState<{
    state: WaitState;
    kind: "bet" | "trade";
    amount: string;
    walletName: string;
    plate: string;
    principal: bigint;
    owed: bigint;
    figures?: string[];
    /** A bet that was not placed after the Loan paid out: what placing it again needs. */
    retry?: Extract<BorrowOutcome, { betFailed: string }>["retry"];
  }>();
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
    readLimits().then(setLimits, () => undefined);
  }, []);

  const card = reveal.card.address;

  const sell = async () => {
    if (!wallet) return openConnect();
    setBusy(true);
    setError(undefined);
    try {
      const { refund, signature } = await sellCard(wallet, card, reveal.buyback);
      saveReceipt(card, "sale", signature);
      setSoldReceipt(loadReceipt(card, "sale"));
      recordSold(browserStore(), wallet.address, {
        card,
        name: reveal.card.name,
        imageUrl: reveal.card.imageUrl,
        refund: refund.toString(),
        at: Date.now(),
        signature,
      });
      setSold(refund);
    } catch (e) {
      setError(describeError(e));
      // the button named a price Collector Crypt no longer offers: read the Card again so it names the new one
      if (e instanceof SalePriceChanged) void onChanged();
    } finally {
      setBusy(false);
    }
  };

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
    setWait((w) => (w ? { ...w, state: { phase: "running", step: "place", approving: false } } : w));
    // The Loan the bet is for must still be open: left up past the Deadline, the Card may have been sold meanwhile, and a
    // bet placed then would be for a Loan that no longer exists.
    const loan = await fetchLoanForCard(address(card)).catch(() => undefined);
    if (loan?.state !== "drawn" || loan.loanNumber !== retry.loanNumber) {
      setBusy(false);
      goToCard();
      return;
    }
    const placed = await runBet({
      wallet,
      card,
      loanNumber: retry.loanNumber,
      cardSeen: { name: reveal.card.name, imageUrl: reveal.card.imageUrl },
      pick: { ...retry.pick, accepted: undefined },
      title: retry.title,
      network: NETWORK === "mainnet" ? "mainnet" : "devnet",
      available: retry.pick.amount,
      onProgress: (p) => step({ type: "progress", ...p }),
      confirm: askBet,
    });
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

  const borrow = async (choice: Parameters<typeof runBorrow>[0]["choice"]) => {
    if (!wallet || !limits) return;
    setBusy(true);
    setError(undefined);
    const amount = formatUsdc(choice.principal);
    const isBet = "pick" in choice;
    setWait({
      state: startWait(resume),
      kind: isBet || "pm" in choice ? "bet" : "trade",
      amount,
      walletName: wallet.name,
      plate:
        "pm" in choice
          ? `${choice.pm.side.toUpperCase()} · ${amount}`
          : isBet
            ? `${choice.pick.outcomeLabel ?? choice.pick.option.label} · ${amount}`
            : `${choice.side === "long" ? "Long" : "Short"} ${choice.market} · ${choice.leverage}x · ${amount}`,
      principal: choice.principal,
      owed: choice.principal + feeFor(choice.principal, limits.limits.feeBps),
    });
    const outcome = await runBorrow({
      wallet,
      limits,
      reveal,
      resume,
      choice,
      onProgress: (p) => step({ type: "progress", ...p }),
      confirmBet: askBet,
    });
    setBusy(false);
    if (outcome.ok && outcome.betFailed !== undefined) {
      setWait((w) => (w ? { ...w, retry: outcome.retry } : w));
      step({ type: "failed", borrowed: true, message: outcome.betFailed });
      return;
    }
    if (!outcome.ok && outcome.cancelled) {
      // The Player saw the bet's new terms and said no before anything was borrowed: back to the ticket as it was.
      setWait(undefined);
      return;
    }
    if (outcome.ok) {
      setWait((w) => (w ? { ...w, figures: resultFigures(outcome) } : w));
      step({ type: "done" });
      return;
    }
    step({ type: "failed", borrowed: false, message: outcome.message });
    setError(outcome.message);
    if (outcome.cannotBorrow) setCannotBorrow(outcome.message);
    if (outcome.deposited && !resume) {
      setSheet(false);
      // the Card is in its Custody now: the screen shows it as deposited (a failed read leaves the screen as it is)
      await Promise.resolve(onChanged()).catch(() => undefined);
    }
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
    void handOverToCard({
      closeTicket: () => setSheet(false),
      navigate: () => router.replace(then ? `${cardPath(card)}?then=${then}` : cardPath(card)),
      reload: async () => onChanged(),
      closeWait: () => setWait(undefined),
    });
  // A result stays on the stage long enough to be read, then the screen becomes the live Card; a tap goes at once.
  const placedNow = wait?.state.phase === "done";
  // biome-ignore lint/correctness/useExhaustiveDependencies: the hand-over runs once, when the result arrives
  useEffect(() => {
    if (!placedNow) return;
    const t = setTimeout(() => goToCard(), RESULT_HOLD_MS);
    return () => clearTimeout(t);
  }, [placedNow]);
  const waitLayer = wait ? (
    <CardWait
      state={wait.state}
      kind={wait.kind}
      amount={wait.amount}
      walletName={wait.walletName}
      card={{ imageUrl: reveal.card.imageUrl, name: reveal.card.name }}
      plate={wait.plate}
      figures={wait.figures}
      owedSplit={
        wait.state.phase === "failed" && wait.state.borrowed
          ? `${wait.amount} borrowed + ${formatOwed(wait.owed - wait.principal)} fee`
          : undefined
      }
      actions={
        wait.state.phase === "done"
          ? [{ label: "See your Card", onClick: () => goToCard() }]
          : wait.state.phase === "failed" && wait.state.borrowed
            ? [
                // Three ways on fit under the Card on a phone: with the bet to try again, giving the Card up is left to
                // the Card's own screen, where "Not now" leads.
                ...(wait.retry ? [{ label: "Try the bet again", onClick: () => void retryBet() }] : []),
                { label: `Repay ${formatOwed(wait.owed)}`, onClick: () => goToCard("repay") },
                ...(wait.retry ? [] : [{ label: "Give up the Card", onClick: () => goToCard("giveup") }]),
                { label: "Not now", onClick: () => goToCard(), link: true },
              ]
            : wait.state.phase === "failed"
              ? [{ label: "Back", onClick: () => setWait(undefined) }]
              : []
      }
    />
  ) : null;

  if (sold !== undefined) {
    return (
      <SoldView
        name={reveal.card.name}
        imageUrl={reveal.card.imageUrl}
        received={sold}
        receipt={soldReceipt}
      />
    );
  }

  const closeSheet = () => {
    if (busy) return; // the Deposit and the loan are under way: the ticket stays until they finish
    setError(undefined);
    setSheet(false);
  };
  if (sheet && limits) {
    return (
      <>
        <TradeTicket
          reveal={reveal}
          limits={limits.limits}
          busy={busy}
          error={error}
          cannotBorrow={cannotBorrow}
          onBorrow={borrow}
          onBack={closeSheet}
        />
        <BetConfirm confirm={confirm} />
        {waitLayer}
      </>
    );
  }

  if (resume) {
    return (
      <main className="screen">
        {waitLayer}
        <Stage badge={<Badge label="Buyback Price" amount={formatUsdc(reveal.buyback)} />}>
          <CardImage url={reveal.card.imageUrl} name={reveal.card.name} />
        </Stage>
        <div className="below">
          <h1 className="title">Card deposited</h1>
          <p className="subtitle">
            Your Card is in its Custody and nothing is owed. You can take it back at any time.
          </p>
        </div>
        <div className="actions">
          {error ? (
            <p className="error" role="alert">
              {error}
            </p>
          ) : null}
          <button type="button" className="btn primary" disabled={busy} onClick={() => setSheet(true)}>
            Continue
          </button>
          <button type="button" className="btn secondary" disabled={busy} onClick={giveBack}>
            {busy ? "Returning your Card" : "Return the Card"}
          </button>
        </div>
      </main>
    );
  }

  return (
    <>
      {waitLayer}
      <OwnedScreen
        reveal={reveal}
        receipt={purchase}
        pack={pack}
        selling={busy}
        error={error}
        canAct={wallet !== undefined}
        onSell={sell}
        onKeep={() => router.push(CARDS)}
        justRipped={justRipped}
        onBorrow={borrowable ? () => (wallet ? setSheet(true) : openConnect()) : undefined}
        note={borrowable ? undefined : "This Card cannot be borrowed against. You can still sell it back."}
        bets={bets}
      />
    </>
  );
}

/** How long the result stays on the stage before the screen becomes the live Card. */
const RESULT_HOLD_MS = 2400;

/** The result's figures in plain text: a trade's entry and liquidation, a bet's payout (and that it waits to fill). */
function resultFigures(outcome: { trade?: SimulatedTrade; bet?: StoredBet }): string[] {
  const t = outcome.trade;
  if (t?.entryPrice !== undefined) {
    return [
      `Entry ${formatUsdc(t.entryPrice)}`,
      `Liquidation ${formatUsdc(liquidationPriceOf(t.side, t.leverage, t.entryPrice))}`,
      SIMULATED_RESULT_LINE,
    ];
  }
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
