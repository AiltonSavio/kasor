"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import { collectClaim, readClaimBalance } from "@/lib/claim";
import { describeError } from "@/lib/flow";
import { browserStore, readSold } from "@/lib/history";
import type { MarketKey } from "@/lib/markets";
import { formatUsdc } from "@/lib/money";
import { cents, positionState } from "@/lib/position";
import { chartPoints, fetchCandles, pnlSeries } from "@/lib/priceHistory";
import { cardPath, HOME } from "@/lib/routes";
import { fetchMarketPrice, isFilled, loadTrade, markTrade } from "@/lib/trade";
import { useCardNames } from "@/lib/useCardNames";
import { useYours } from "@/lib/useYours";
import { buildSections, type YoursRow } from "@/lib/yoursSections";
import { Collect } from "./Collect";
import { SiteHeader } from "./SiteHeader";
import { useWallet } from "./WalletContext";
import { YoursList } from "./YoursList";

const GRADE = /\b(PSA|BGS|CGC|SGC)\s*\d+(?:\.\d)?\b/i;

/** Your Cards, a screen of its own: totals, then each Card in the section for where it is: perp, prediction market, owned. */
export function CardsScreen() {
  const { wallet, openConnect } = useWallet();
  const { yours, error } = useYours(wallet?.address);
  const [claimable, setClaimable] = useState(0n);
  const [busy, setBusy] = useState(false);
  const [collectError, setCollectError] = useState<string>();
  const [prices, setPrices] = useState<Partial<Record<MarketKey, bigint>>>({});
  const [sparks, setSparks] = useState<Record<string, number[]>>({});
  const [now, setNow] = useState(() => new Date());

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

  useEffect(() => {
    const id = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(id);
  }, []);

  const collect = async () => {
    if (!wallet) return;
    setBusy(true);
    setCollectError(undefined);
    try {
      await collectClaim(wallet);
      await refreshClaim();
    } catch (e) {
      setCollectError(describeError(e));
    } finally {
      setBusy(false);
    }
  };

  // The live price of each market with an open position, read again every 30 seconds.
  const marketsInUse = [
    ...new Set(
      (yours?.loans ?? [])
        .filter((l) => l.loan.state === "drawn")
        .flatMap((l) => {
          const trade = loadTrade(l.card.address);
          return trade ? [trade.market] : [];
        }),
    ),
  ]
    .sort()
    .join(",");
  useEffect(() => {
    if (!marketsInUse) return;
    let cancelled = false;
    const read = () => {
      for (const market of marketsInUse.split(",") as MarketKey[]) {
        fetchMarketPrice(market).then(
          (p) => !cancelled && setPrices((current) => ({ ...current, [market]: p })),
          () => undefined,
        );
      }
    };
    read();
    const id = setInterval(read, 30_000);
    return () => {
      cancelled = true;
      clearInterval(id);
    };
  }, [marketsInUse]);

  const rows: YoursRow[] = useMemo(() => {
    if (!yours) return [];
    const out: YoursRow[] = [];
    for (const item of yours.loans) {
      const value = item.buyback?.available ? item.buyback.price : item.loan.floor;
      const base = { card: item.card.address, name: item.card.name, imageUrl: item.card.imageUrl, value };
      const trade = item.loan.state === "drawn" ? loadTrade(item.card.address) : undefined;
      if (trade && isFilled(trade)) {
        const mark = markTrade(trade, prices[trade.market] ?? trade.entryPrice);
        out.push({
          ...base,
          kind: "perp",
          market: trade.market,
          pnl: mark.pnl,
          owed: item.loan.principal + item.loan.fee,
          side: trade.side,
          leverage: trade.leverage,
          deadline: item.loan.deadline,
          spark: sparks[item.card.address],
        });
      } else {
        out.push({
          ...base,
          kind: "owned",
          status: item.loan.state === "drawn" ? "On loan" : "Deposited, nothing owed",
          grade: GRADE.exec(item.card.name)?.[0],
        });
      }
    }
    for (const reveal of yours.held) {
      out.push({
        kind: "owned",
        card: reveal.card.address,
        name: reveal.card.name,
        imageUrl: reveal.card.imageUrl,
        value: reveal.buyback,
        grade: GRADE.exec(reveal.card.name)?.[0],
        windowEndsAt: reveal.buybackEndsAt,
      });
    }
    return out;
  }, [yours, prices, sparks]);

  // A sparkline per position: its profit and loss at each close since entry, from Coinbase's candles.
  const positionKey = yours?.loans
    .map((l) => (l.loan.state === "drawn" ? l.card.address : ""))
    .filter(Boolean)
    .join(",");
  useEffect(() => {
    if (!yours || !positionKey) return;
    let cancelled = false;
    (async () => {
      for (const item of yours.loans) {
        const trade = item.loan.state === "drawn" ? loadTrade(item.card.address) : undefined;
        if (!trade || !isFilled(trade) || trade.filledAt === undefined) continue;
        const entryTime = Math.floor(trade.filledAt / 1000);
        const candles = await fetchCandles(trade.market, entryTime, Math.floor(Date.now() / 1000));
        if (cancelled) return;
        const points = chartPoints(
          candles,
          { time: entryTime, price: trade.entryPrice },
          {
            time: Math.floor(Date.now() / 1000),
            price: candles[candles.length - 1]?.close ?? trade.entryPrice,
          },
        );
        const series = pnlSeries(
          trade,
          points.map((p) => ({ time: p.time, close: p.price })),
        ).map((p) => Number(p.pnl));
        setSparks((current) => ({ ...current, [item.card.address]: series }));
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [yours, positionKey]);

  const nameOf = useCardNames(rows);
  const named = rows.map((r) => ({ ...r, name: nameOf(r.card, r.name) }));
  const { totals } = buildSections(rows);
  const sold = wallet
    ? readSold(browserStore(), wallet.address).filter((r) => !rows.some((row) => row.card === r.card))
    : [];
  const nowSeconds = BigInt(Math.floor(now.getTime() / 1000));
  const positions = totals.positions;
  const positionsState = positionState(positions);

  return (
    <div className="page">
      <SiteHeader />
      <main className="cards-screen">
        <h1 className="terms-title">Your Cards</h1>
        <Collect amount={claimable} busy={busy} onCollect={collect} />
        {collectError ? (
          <p className="error" role="alert">
            {collectError}
          </p>
        ) : null}
        {!wallet ? (
          <div className="cards-empty">
            <p>Connect a wallet to see your Cards.</p>
            <button type="button" className="btn secondary" onClick={openConnect}>
              Connect wallet
            </button>
          </div>
        ) : !yours ? (
          <p className="muted" aria-live="polite">
            {error ?? "Reading your Cards"}
          </p>
        ) : rows.length === 0 && sold.length === 0 ? (
          <div className="cards-empty">
            <p>You have no Cards yet.</p>
            <Link className="btn secondary" href={HOME}>
              Rip a pack
            </Link>
          </div>
        ) : (
          <>
            <dl className="yours-totals">
              <div>
                <dt>Cards</dt>
                <dd>{formatUsdc(totals.cards)}</dd>
              </div>
              <div>
                <dt>Owed</dt>
                <dd>{formatUsdc(totals.owed)}</dd>
              </div>
              <div>
                <dt>Positions</dt>
                <dd className={`pnl-${positionsState}`}>
                  {positionsState === "profit" ? "+" : positionsState === "loss" ? "−" : ""}
                  {cents(positions < 0n ? -positions : positions)}
                </dd>
              </div>
            </dl>
            <YoursList rows={named} now={nowSeconds} nowDate={now} />
            {sold.length > 0 ? (
              <section className="yours-section" aria-labelledby="sec-sold">
                <h2 id="sec-sold" className="yours-heading">
                  Sold<span className="yours-count">{sold.length}</span>
                </h2>
                <ul className="yours-rows">
                  {sold.map((r) => (
                    <li key={r.card}>
                      <Link className="yours-row" href={cardPath(r.card)}>
                        {r.imageUrl ? (
                          // biome-ignore lint/performance/noImgElement: the Player's own Card from Collector Crypt
                          <img className="card-thumb dim" src={r.imageUrl} alt="" />
                        ) : (
                          <span className="card-thumb" />
                        )}
                        <span className="yours-text">
                          <span className="yours-name">{r.name}</span>
                          <span className="muted">Sold</span>
                        </span>
                        <span className="yours-side">
                          <span className="yours-value">{formatUsdc(BigInt(r.refund))}</span>
                        </span>
                      </Link>
                    </li>
                  ))}
                </ul>
              </section>
            ) : null}
          </>
        )}
      </main>
    </div>
  );
}
