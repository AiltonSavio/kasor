"use client";

import { address } from "@solana/kit";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import { withBetMark } from "@/lib/betMarks";
import { collectClaim, readClaimBalance } from "@/lib/claim";
import { NETWORK } from "@/lib/config";
import { describeError } from "@/lib/flow";
import { showsNoCards } from "@/lib/giveUp";
import { browserStore, readSold, recordSold, soldRecord } from "@/lib/history";
import type { MarketKey } from "@/lib/markets";
import { formatUsdc } from "@/lib/money";
import { cents, positionState } from "@/lib/position";
import { betSummary } from "@/lib/predict/store";
import { loadBet, readBetState } from "@/lib/predictRun";
import { saveReceipt } from "@/lib/receipts";
import { cardPath, HOME } from "@/lib/routes";
import { fetchSalesOnChain } from "@/lib/soldOnChain";
import { fetchMarketPrice, isFilled, loadTrade, markTrade } from "@/lib/trade";
import { useCardNames } from "@/lib/useCardNames";
import { fetchCardInfo, useYours } from "@/lib/useYours";
import { buildSections, type YoursRow } from "@/lib/yoursSections";
import { Collect } from "./Collect";
import { ExplorerLink } from "./ExplorerLink";
import { GlowSlab } from "./GlowSlab";
import { Pill } from "./Pill";
import { SiteHeader } from "./SiteHeader";
import { YoursSkeleton } from "./Skeletons";
import { Tile } from "./Tile";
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
  const [collectSignature, setCollectSignature] = useState<string>();
  const [prices, setPrices] = useState<Partial<Record<MarketKey, bigint>>>({});
  const [now, setNow] = useState(() => new Date());
  // Each prediction bet's profit or loss, read again every minute.
  const [betPnl, setBetPnl] = useState<Record<string, bigint>>({});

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
      const signature = await collectClaim(wallet);
      saveReceipt(wallet.address, "collect", signature);
      setCollectSignature(signature);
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

  const betCards = (yours?.loans ?? [])
    .filter((l) => l.loan.state === "drawn" && loadBet(l.card.address) !== undefined)
    .map((l) => l.card.address)
    .sort()
    .join(",");
  // The bets' marks are read when the list opens, every minute, and again whenever the Player comes back to it (the tab shows
  // again, the window is focused), so the list and the Card the Player opens from it read the same marks. A read that finds no
  // figure removes the old one: nothing is shown rather than a stale number.
  useEffect(() => {
    if (!betCards) return;
    let cancelled = false;
    const read = async () => {
      for (const card of betCards.split(",")) {
        const stored = loadBet(card);
        if (!stored) continue;
        const r = await readBetState(stored);
        if (cancelled) return;
        const pnl = r.figures.pnlUsd;
        setBetPnl((c) => withBetMark(c, card, pnl));
      }
    };
    const again = () => {
      if (document.visibilityState === "visible") void read();
    };
    void read();
    const id = setInterval(read, 60_000);
    document.addEventListener("visibilitychange", again);
    window.addEventListener("focus", again);
    return () => {
      cancelled = true;
      clearInterval(id);
      document.removeEventListener("visibilitychange", again);
      window.removeEventListener("focus", again);
    };
  }, [betCards]);

  const rows: YoursRow[] = useMemo(() => {
    if (!yours) return [];
    const out: YoursRow[] = [];
    for (const item of yours.loans) {
      const value = item.buyback?.available ? item.buyback.price : item.loan.floor;
      const base = { card: item.card.address, name: item.card.name, imageUrl: item.card.imageUrl, value };
      const trade = item.loan.state === "drawn" ? loadTrade(item.card.address) : undefined;
      const bet = item.loan.state === "drawn" && !trade ? loadBet(item.card.address) : undefined;
      if (bet && bet.kind !== "failed") {
        const sum = betSummary(bet);
        out.push({
          ...base,
          kind: "bet",
          pnl: betPnl[item.card.address],
          owed: item.loan.principal + item.loan.fee,
          question: sum.title,
          outcome: sum.isYes ? "yes" : "no",
          deadline: item.loan.deadline,
        });
      } else if (trade && isFilled(trade)) {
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
  }, [yours, prices, betPnl]);

  // The Bot's sales leave a trace on the chain (a Settle credits the Player's Claim account): read them once when the list
  // opens and keep them with the sales this browser made itself, so a sold Card is listed whoever sold it.
  const [, setSoldTick] = useState(0);
  useEffect(() => {
    if (!wallet) return;
    let cancelled = false;
    (async () => {
      const store = browserStore();
      let changed = false;
      for (const sale of await fetchSalesOnChain(address(wallet.address))) {
        if (soldRecord(store, wallet.address, sale.card)) continue;
        let name = "Your Card";
        let imageUrl: string | undefined;
        try {
          const info = await fetchCardInfo(address(sale.card));
          name = info.name;
          imageUrl = info.imageUrl;
        } catch {
          // the Card's details could not be read: the sale is still listed, under a plain name
        }
        recordSold(store, wallet.address, {
          card: sale.card,
          name,
          imageUrl,
          refund: sale.received.toString(),
          price: sale.price.toString(),
          at: sale.at,
          signature: sale.signature,
        });
        changed = true;
      }
      if (changed && !cancelled) setSoldTick((n) => n + 1);
    })();
    return () => {
      cancelled = true;
    };
  }, [wallet]);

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
        <Collect amount={claimable} busy={busy} onCollect={collect} signature={collectSignature} />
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
          error ? (
            <p className="muted" aria-live="polite">
              {error}
            </p>
          ) : (
            <YoursSkeleton />
          )
        ) : showsNoCards({ cards: rows.length, sold: sold.length, claimable }) ? (
          <div className="cards-empty">
            <div className="empty-packs" aria-hidden="true">
              {[25, 50, 100].map((price) => (
                // biome-ignore lint/performance/noImgElement: static pack art
                <img
                  key={price}
                  className={`empty-pack empty-pack-${price}`}
                  src={`/packs/pack-${price}.webp`}
                  alt=""
                />
              ))}
            </div>
            <p className="empty-line">No Cards yet. Rip a pack to get your first.</p>
            <Link className="btn primary empty-cta" href={HOME}>
              Rip a pack
            </Link>
          </div>
        ) : (
          <>
            <div className="stat-row totals3">
              <Tile label="Cards" value={formatUsdc(totals.cards)} />
              <Tile label="Owed" value={formatUsdc(totals.owed)} />
              <Tile
                label="Positions"
                tone={positionsState === "flat" ? undefined : positionsState}
                value={`${positionsState === "profit" ? "+" : positionsState === "loss" ? "\u2212" : ""}${cents(positions < 0n ? -positions : positions)}`}
              />
            </div>
            <YoursList rows={named} now={nowSeconds} nowDate={now} />
            {sold.length > 0 ? (
              <section className="yours-section" aria-labelledby="sec-sold">
                <h2 id="sec-sold" className="yours-heading">
                  Sold<span className="yours-count">{sold.length}</span>
                </h2>
                <ul className="yours-card">
                  {sold.map((r) => (
                    <li key={r.card}>
                      <Link className="yours-row" href={cardPath(r.card)}>
                        <GlowSlab url={r.imageUrl} name={r.name} className="yours-thumb" />
                        <span className="yours-text">
                          <span className="yours-name" title={r.name}>
                            {r.name}
                          </span>
                          <span className="muted yours-sub">
                            {r.price !== undefined
                              ? `Sold for ${formatUsdc(BigInt(r.price))}, you received ${formatUsdc(BigInt(r.refund))}`
                              : `Sold for ${formatUsdc(BigInt(r.refund))}`}
                          </span>
                        </span>
                        <span className="yours-tag">
                          <Pill>Sold</Pill>
                        </span>
                        <span className="yours-result">
                          <span className="yours-pnl tone-flat">{formatUsdc(BigInt(r.refund))}</span>
                        </span>
                      </Link>
                      <ExplorerLink
                        signature={r.signature}
                        network={NETWORK === "mainnet" ? "mainnet" : "devnet"}
                        what="sale"
                      />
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
