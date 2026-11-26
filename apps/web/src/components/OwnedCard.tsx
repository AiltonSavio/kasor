"use client";

import { address } from "@solana/kit";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { feeFor } from "@/lib/borrow";
import { runBorrow } from "@/lib/borrowRun";
import { packOf } from "@/lib/cardData";
import { type LimitsRead, readLimits } from "@/lib/chain";
import { describeError, type Reveal, sellCard } from "@/lib/flow";
import { browserStore, recordSold } from "@/lib/history";
import { takeJustRipped } from "@/lib/justRipped";
import { refOf } from "@/lib/loanRef";
import { fetchLoanForCard } from "@/lib/loans";
import { formatUsdc } from "@/lib/money";
import { rippedFrom } from "@/lib/packSelection";
import type { Pack } from "@/lib/packs";
import { paysLine } from "@/lib/predict/question";
import type { StoredBet } from "@/lib/predict/store";
import type { BetFigures } from "@/lib/predictRun";
import { loadReceipt, type Receipt, saveLoanReceipt, saveReceipt } from "@/lib/receipts";
import { CARDS, cardPath } from "@/lib/routes";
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
}: {
  reveal: Reveal;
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
    readLimits().then(setLimits);
  }, []);

  const card = reveal.card.address;

  const sell = async () => {
    if (!wallet) return openConnect();
    setBusy(true);
    setError(undefined);
    try {
      const { refund, signature } = await sellCard(wallet, card);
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
    } finally {
      setBusy(false);
    }
  };

  const borrow = async (choice: Parameters<typeof runBorrow>[0]["choice"]) => {
    if (!wallet || !limits) return;
    setBusy(true);
    setError(undefined);
    const amount = formatUsdc(choice.principal);
    const isBet = "pick" in choice;
    setWait({
      state: startWait(resume),
      kind: isBet ? "bet" : "trade",
      amount,
      walletName: wallet.name,
      plate: isBet
        ? `${choice.pick.outcomeLabel ?? choice.pick.option.label} · ${amount}`
        : `${choice.side === "long" ? "Long" : "Short"} ${choice.market} · ${choice.leverage}x · ${amount}`,
      principal: choice.principal,
      owed: choice.principal + feeFor(choice.principal, limits.limits.feeBps),
    });
    const step = (event: WaitEvent) => setWait((w) => (w ? { ...w, state: waitReduce(w.state, event) } : w));
    const outcome = await runBorrow({
      wallet,
      limits,
      reveal,
      resume,
      choice,
      onProgress: (p) => step({ type: "progress", ...p }),
      confirmBet: (figures) =>
        new Promise<boolean>((resolve) =>
          setConfirm({
            figures,
            answer: (yes) => {
              setConfirm(undefined);
              resolve(yes);
            },
          }),
        ),
    });
    setBusy(false);
    if (outcome.ok && outcome.betFailed !== undefined) {
      step({ type: "failed", borrowed: true, message: outcome.betFailed });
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
      onChanged(); // the Card is in its Custody now: the screen shows it as deposited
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
      onChanged();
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
          ? `${wait.amount} borrowed + ${formatUsdc(wait.owed - wait.principal)} fee`
          : undefined
      }
      actions={
        wait.state.phase === "done"
          ? [{ label: "See your Card", onClick: () => goToCard() }]
          : wait.state.phase === "failed" && wait.state.borrowed
            ? [
                { label: `Repay ${formatUsdc(wait.owed)}`, onClick: () => goToCard("repay") },
                { label: "Give up the Card", onClick: () => goToCard("giveup") },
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
    ];
  }
  const b = outcome.bet;
  if (!b || b.kind === "failed") return [];
  const pays = b.kind === "order" ? b.contractsMicro : b.bet.contractsMicro;
  const waiting = b.kind === "stand-in" && b.bet.fillsAt > BigInt(Math.floor(Date.now() / 1000));
  return [
    ...(pays ? [paysLine(b.label, formatUsdc(pays))] : []),
    ...(waiting ? ["Waiting for the order to fill"] : []),
  ];
}
