"use client";

import { address } from "@solana/kit";
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { formatDeadline } from "@/lib/borrow";
import { usdcBalance } from "@/lib/chain";
import { collectClaim, readClaimBalance } from "@/lib/claim";
import { NETWORK } from "@/lib/config";
import { sendAndConfirmFailure } from "@/lib/errors";
import { exitMessage, fetchLastExit, type LoanExit } from "@/lib/exit";
import { playerSettle, reclaimWithDebt } from "@/lib/exits";
import { describeError } from "@/lib/flow";
import { formatCountdown, reclaimOutcome, settleOutcome } from "@/lib/live";
import { fetchLoanForCard, type OpenLoan } from "@/lib/loans";
import { formatSigned, formatUsdc } from "@/lib/money";
import {
  closeTrade,
  fetchSolPrice,
  fillTrade,
  isFilled,
  loadTrade,
  markTrade,
  type SimulatedTrade,
  saveTrade,
} from "@/lib/trade";
import { type CardInfo, fetchCardInfo } from "@/lib/useYours";
import { Badge } from "./Badge";
import { CardImage } from "./CardImage";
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
      <p className="muted">Simulated on devnet: no order exists.</p>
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

  // The Loan is gone: how it ended is in the chain's own event, not in what this browser remembers.
  useEffect(() => {
    if (loan !== null) return;
    let cancelled = false;
    fetchLastExit(address(card)).then((found) => {
      if (cancelled) return;
      setExit(found);
      setExitRead(true);
    });
    return () => {
      cancelled = true;
    };
  }, [loan, card]);

  // The live price: read every ten seconds while a trade is open; fills a trade that was only requested.
  useEffect(() => {
    if (!trade || trade.status === "closed") return;
    let cancelled = false;
    const tick = async () => {
      try {
        const p = await fetchSolPrice();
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
    fetchSolPrice().then(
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
    const sold = !mine && (trade !== undefined || exit?.kind === "settled");
    return (
      <main className="screen">
        {art(null, sold)}
        <div className="below center">
          <h1 className="title">{mine ? "Card returned" : sold ? "Card sold" : "No open Loan"}</h1>
          <p className="subtitle">
            {mine
              ? `You have ${info.name} back.`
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
          <p className="subtitle">{info.name}. Nothing is owed. Go home to continue or take it back.</p>
        </div>
        <div className="actions">
          <Link className="btn primary" href="/">
            Home
          </Link>
        </div>
      </main>
    );
  }

  const left = loan.deadline - now;
  const owed = loan.principal + loan.fee;
  return (
    <main className="screen live">
      <div className="below center live-head">
        <h1 className="title">
          {trade ? `SOL ${trade.side === "long" ? "Long" : "Short"} ${trade.leverage}x` : "Loan open"}
        </h1>
        {mark ? (
          <p className="pnl">{formatSigned(mark.pnl)}</p>
        ) : (
          <p className="subtitle">Waiting for the order to fill</p>
        )}
      </div>
      {art(<Badge label="Buyback Price" amount={formatUsdc(loan.floor)} />)}
      <div className="below center numbers">
        {mark ? (
          <>
            <p>Position value {formatUsdc(mark.value)}</p>
            <p>Liquidation {formatUsdc(mark.liquidationPrice)}</p>
          </>
        ) : null}
        <p>
          <span className="chip amber" title="Time to the Deadline">
            {formatCountdown(left)}
          </span>
        </p>
        <p className="muted">
          Owed {formatUsdc(owed)} · Deadline {formatDeadline(loan.deadline)}
        </p>
        {NETWORK === "devnet" && loan.deadline - loan.drawnAt <= 1800n ? (
          <p className="muted">
            The sandbox uses a short 15-minute Deadline so you can watch the automatic sale. On mainnet the
            Deadline is hours before the buyback window ends.
          </p>
        ) : null}
        {left <= 0n ? (
          <p className="muted">
            The Deadline passed. Anyone can sell this Card now; your share would wait here to collect.
          </p>
        ) : null}
        {trade ? <TradeSteps trade={trade} /> : null}
      </div>
      <div className="actions">
        {error ? (
          <p className="error" role="alert">
            {error}
          </p>
        ) : null}
        {!isPlayer ? (
          <p className="muted center">Connect the wallet that borrowed to reclaim or give up this Card.</p>
        ) : null}
        <button
          type="button"
          className="btn primary"
          disabled={!isPlayer || busy !== undefined}
          onClick={reclaim}
        >
          {busy === "reclaim" ? "Reclaiming" : "Reclaim"}
        </button>
        <button
          type="button"
          className="btn secondary"
          disabled={!isPlayer || busy !== undefined}
          onClick={giveUp}
        >
          {busy === "settle" ? "Selling" : "Give up the Card"}
        </button>
      </div>
    </main>
  );
}
