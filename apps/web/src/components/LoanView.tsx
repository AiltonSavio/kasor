"use client";

import { address } from "@solana/kit";
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { niceName } from "@/lib/cardName";
import { usdcBalance } from "@/lib/chain";
import { collectClaim, readClaimBalance } from "@/lib/claim";
import { sendAndConfirmFailure } from "@/lib/errors";
import { exitMessage, exitTitle, fetchLastExit, type LoanExit } from "@/lib/exit";
import { playerSettle, reclaimWithDebt } from "@/lib/exits";
import { describeError } from "@/lib/flow";
import { reclaimOutcome, settleOutcome } from "@/lib/live";
import { fetchLoanForCard, type OpenLoan } from "@/lib/loans";
import { DEFAULT_MARKET } from "@/lib/markets";
import { formatUsdc } from "@/lib/money";
import { type Candle, chartPoints, fetchCandles } from "@/lib/priceHistory";
import {
  closeTrade,
  fetchMarketPrice,
  fillTrade,
  isFilled,
  loadTrade,
  markTrade,
  type SimulatedTrade,
  saveTrade,
} from "@/lib/trade";
import { type CardInfo, fetchCardInfo } from "@/lib/useYours";
import { Badge } from "./Badge";
import { CardData } from "./CardData";
import { CardImage } from "./CardImage";
import { PerpLoan } from "./PerpLoan";
import { Stage } from "./Stage";
import { useWallet } from "./WalletContext";

type Result =
  | { kind: "returned"; headline: string; line: string }
  | { kind: "sold"; headline: string; line: string; price: bigint };

const STEPS = [
  { key: "requested", label: "Order sent" },
  { key: "open", label: "Filled" },
  { key: "closed", label: "Closed" },
] as const;

/** The three separate states of the simulated order, with its prices. */
function TradeSteps({ trade }: { trade: SimulatedTrade }) {
  const at = STEPS.findIndex((s) => s.key === trade.status);
  return (
    <div className="steps-trade">
      <ol aria-label="Order status">
        {STEPS.map((step, i) => (
          <li key={step.key} className={i <= at ? "done" : ""} aria-current={i === at ? "step" : undefined}>
            {step.label}
            {step.key === "open" && trade.entryPrice !== undefined
              ? ` at ${formatUsdc(trade.entryPrice)}`
              : ""}
            {step.key === "closed" && trade.exitPrice !== undefined
              ? ` at ${formatUsdc(trade.exitPrice)}`
              : ""}
          </li>
        ))}
      </ol>
    </div>
  );
}

/**
 * The Loan for one Card, read from the chain: the live Card while it is drawn, the result of an exit, or what a Player
 * finds when someone else settled while they were away.
 */
export function LoanView({ card }: { card: string }) {
  const { wallet } = useWallet();
  const [loan, setLoan] = useState<OpenLoan | null>();
  const [info, setInfo] = useState<CardInfo>();
  const [trade, setTrade] = useState<SimulatedTrade>();
  const [price, setPrice] = useState<bigint>();
  const [now, setNow] = useState(() => BigInt(Math.floor(Date.now() / 1000)));
  const [failed, setFailed] = useState(false);
  const [claimable, setClaimable] = useState<bigint>(0n);
  const [busy, setBusy] = useState<"reclaim" | "settle" | "collect" | undefined>();
  const [error, setError] = useState<string>();
  const [result, setResult] = useState<Result>();
  const [candles, setCandles] = useState<Candle[]>([]);
  const [exit, setExit] = useState<LoanExit>();
  const [exitRead, setExitRead] = useState(false);

  const load = useCallback(async () => {
    const cardAddress = address(card);
    const [l, c] = await Promise.all([fetchLoanForCard(cardAddress), fetchCardInfo(cardAddress)]);
    setLoan(l ?? null);
    setInfo(c);
    setTrade(loadTrade(card));
  }, [card]);

  useEffect(() => {
    load().catch(() => setFailed(true));
    const id = setInterval(() => setNow(BigInt(Math.floor(Date.now() / 1000))), 1000);
    return () => clearInterval(id);
  }, [load]);

  // The market's price since the position's entry, from Coinbase's candles; read again each minute while the trade is open.
  const filledAt = trade?.filledAt;
  const market = trade?.market ?? DEFAULT_MARKET;
  const tradeOpen = trade !== undefined && trade.status !== "closed" && isFilled(trade);
  useEffect(() => {
    if (!tradeOpen || filledAt === undefined) return;
    let cancelled = false;
    const read = async () => {
      const read = await fetchCandles(market, Math.floor(filledAt / 1000), Math.floor(Date.now() / 1000));
      if (!cancelled) setCandles(read);
    };
    void read();
    const id = setInterval(read, 60_000);
    return () => {
      cancelled = true;
      clearInterval(id);
    };
  }, [tradeOpen, filledAt, market]);

  // The Loan is gone: how it ended is in the chain's own event, not in what this browser remembers.
  useEffect(() => {
    if (loan !== null) return;
    let cancelled = false;
    fetchLastExit(address(card), wallet?.address).then((found) => {
      if (cancelled) return;
      setExit(found);
      setExitRead(true);
    });
    return () => {
      cancelled = true;
    };
  }, [loan, card, wallet?.address]);

  // The live price: read every ten seconds while a trade is open; fills a trade that was only requested.
  useEffect(() => {
    if (!trade || trade.status === "closed") return;
    let cancelled = false;
    const tick = async () => {
      try {
        const p = await fetchMarketPrice(trade.market);
        if (cancelled) return;
        setPrice(p);
        if (trade.status === "requested") {
          const filled = fillTrade(trade, p, Date.now());
          saveTrade(filled);
          setTrade(filled);
        }
      } catch {
        // keep the last price
      }
    };
    void tick();
    const id = setInterval(tick, 10_000);
    return () => {
      cancelled = true;
      clearInterval(id);
    };
  }, [trade]);

  // The Loan is gone but the simulated order is still open: someone else sold the Card, so the order closes now.
  useEffect(() => {
    if (loan !== null || !trade || trade.status === "closed" || !isFilled(trade)) return;
    let cancelled = false;
    fetchMarketPrice(trade.market).then(
      (p) => {
        if (cancelled) return;
        const closed = closeTrade(trade, p, Date.now());
        saveTrade(closed);
        setTrade(closed);
      },
      () => undefined,
    );
    return () => {
      cancelled = true;
    };
  }, [loan, trade]);

  const refreshClaim = useCallback(async () => {
    if (!wallet) return setClaimable(0n);
    try {
      setClaimable(await readClaimBalance(wallet.address));
    } catch {
      setClaimable(0n);
    }
  }, [wallet]);
  useEffect(() => {
    void refreshClaim();
  }, [refreshClaim]);

  const isPlayer = wallet !== undefined && loan?.player === wallet.address;
  const mark =
    trade && isFilled(trade)
      ? markTrade(
          trade,
          trade.status === "closed" && trade.exitPrice ? trade.exitPrice : (price ?? trade.entryPrice),
        )
      : undefined;

  const closeSimulated = () => {
    if (!trade || !isFilled(trade)) return trade;
    const closed = closeTrade(trade, price ?? trade.entryPrice, Date.now());
    saveTrade(closed);
    setTrade(closed);
    return closed;
  };

  const reclaim = async () => {
    if (!wallet || !loan) return;
    setBusy("reclaim");
    setError(undefined);
    try {
      const owed = loan.principal + loan.fee;
      if ((await usdcBalance(wallet.address)) < owed) {
        throw new Error(`You need ${formatUsdc(owed)} of USDC in this wallet to take the Card back.`);
      }
      const pnl = mark?.pnl ?? 0n;
      await reclaimWithDebt(wallet, loan);
      closeSimulated();
      setResult({
        kind: "returned",
        ...reclaimOutcome({ cardName: info?.name ?? "your Card", pnl, fee: loan.fee }),
      });
      setLoan(null);
    } catch (e) {
      setError(sendAndConfirmFailure(e) ?? describeError(e));
    } finally {
      setBusy(undefined);
    }
  };

  const giveUp = async () => {
    if (!wallet || !loan) return;
    setBusy("settle");
    setError(undefined);
    try {
      const { price: sold } = await playerSettle(wallet, loan);
      closeSimulated();
      setResult({
        kind: "sold",
        price: sold,
        ...settleOutcome({ price: sold, owed: loan.principal + loan.fee }),
      });
      setLoan(null);
    } catch (e) {
      setError(sendAndConfirmFailure(e) ?? describeError(e));
    } finally {
      setBusy(undefined);
    }
  };

  const collect = async () => {
    if (!wallet) return;
    setBusy("collect");
    setError(undefined);
    try {
      await collectClaim(wallet);
      await refreshClaim();
    } catch (e) {
      setError(describeError(e));
    } finally {
      setBusy(undefined);
    }
  };

  if (failed) {
    return (
      <main className="screen">
        <h1 className="title">Could not read the Loan</h1>
        <p className="subtitle">Try again in a moment.</p>
      </main>
    );
  }
  if (loan === undefined || !info) {
    return (
      <main className="screen">
        <h1 className="title">Loan</h1>
        <p className="subtitle" aria-live="polite">
          Reading the Loan from the chain
        </p>
      </main>
    );
  }

  const art = (badge: React.ReactNode, dim = false) => (
    <Stage badge={badge}>
      <CardImage url={info.imageUrl} name={info.name} dim={dim} />
    </Stage>
  );

  // A result: after an exit made here.
  if (result) {
    return (
      <main className="screen">
        {art(
          result.kind === "sold" ? <Badge label="Sold for" amount={formatUsdc(result.price)} /> : null,
          result.kind === "sold",
        )}
        <div className="below center">
          <h1 className="title">{result.headline}</h1>
          <p className="subtitle">{result.line}</p>
          {trade ? <TradeSteps trade={trade} /> : null}
        </div>
        <div className="actions">
          <Link className="btn primary" href="/">
            Done
          </Link>
        </div>
      </main>
    );
  }

  // No Loan: it was returned, or sold (perhaps by the Bot while the Player was away).
  if (loan === null) {
    const mine = wallet !== undefined && info.owner === wallet.address;
    const becameOurs = exit?.kind === "forfeited";
    const sold = !mine && !becameOurs && (trade !== undefined || exit?.kind === "settled");
    return (
      <main className="screen">
        {art(null, sold || becameOurs)}
        <div className="below center">
          <h1 className="title">
            {becameOurs ? exitTitle(exit) : mine ? "Card returned" : sold ? "Card sold" : "No open Loan"}
          </h1>
          <p className="subtitle">
            {becameOurs
              ? exitMessage(exit)
              : mine
                ? exitRead && exit?.kind === "reclaimed"
                  ? exitMessage(exit)
                  : `You have ${niceName(info.name)} back.`
                : sold
                  ? exitRead
                    ? exitMessage(exit)
                    : "Reading how this Loan ended."
                  : "This Card has no Loan: it was returned or sold."}
          </p>
          {trade ? <TradeSteps trade={trade} /> : null}
          {error ? (
            <p className="error" role="alert">
              {error}
            </p>
          ) : null}
        </div>
        <div className="actions">
          {claimable > 0n ? (
            <button type="button" className="btn primary" disabled={busy !== undefined} onClick={collect}>
              Collect {formatUsdc(claimable)}
            </button>
          ) : null}
          <Link className={claimable > 0n ? "btn secondary" : "btn primary"} href="/">
            Done
          </Link>
        </div>
      </main>
    );
  }

  const drawn = loan.state === "drawn";
  if (!drawn) {
    return (
      <main className="screen">
        {art(<Badge label="Buyback Price" amount={formatUsdc(loan.floor)} />)}
        <div className="below center">
          <h1 className="title">Card deposited</h1>
          <p className="subtitle">
            {niceName(info.name)}. Nothing is owed. Go home to continue or take it back.
          </p>
        </div>
        <div className="actions">
          <Link className="btn primary" href="/">
            Home
          </Link>
        </div>
      </main>
    );
  }

  const points =
    trade && isFilled(trade) && trade.filledAt !== undefined
      ? chartPoints(
          candles,
          { time: Math.floor(trade.filledAt / 1000), price: trade.entryPrice },
          { time: Math.floor(Date.now() / 1000), price: price ?? trade.entryPrice },
        )
      : [];
  return (
    <PerpLoan
      name={info.name}
      imageUrl={info.imageUrl}
      loan={loan}
      trade={trade}
      mark={mark}
      price={price}
      now={now}
      points={points}
      isPlayer={isPlayer}
      busy={busy}
      error={error}
      steps={trade ? <TradeSteps trade={trade} /> : undefined}
      facts={<CardData card={card} />}
      onReclaim={reclaim}
      onGiveUp={giveUp}
    />
  );
}
