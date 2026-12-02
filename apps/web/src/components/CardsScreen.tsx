"use client";

import { address } from "@solana/kit";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { withBetMark } from "@/lib/betMarks";
import { readClaimBalance } from "@/lib/claim";
import { showsNoCards } from "@/lib/giveUp";
import { browserStore, readSold, recordSold, soldRecord } from "@/lib/history";
import { refOf } from "@/lib/loanRef";
import { fetchLoanForCard } from "@/lib/loans";
import { looseBets, showsLooseBet } from "@/lib/looseBets";
import type { MarketKey } from "@/lib/markets";
import { formatCents, formatOwedCents } from "@/lib/money";
import type { ClosedSides } from "@/lib/pm/holdings";
import { listsClosedPosition, positionsFor, remembered } from "@/lib/pm/position";
import { cents, positionState } from "@/lib/position";
import { LIVE_READ_GAP_MS } from "@/lib/predict/livePrices";
import { betOutcome, outcomeTone } from "@/lib/predict/outcome";
import { betSummary, listBets, type PlacedBet } from "@/lib/predict/store";
import { betIsOver, betStatusWord } from "@/lib/predict/words";
import { type BetRead, loadBet, readBetState } from "@/lib/predictRun";
import { leftTheWallet, unfinishedPurchase } from "@/lib/purchaseWords";
import { tradeResult } from "@/lib/receiptText";
import { HOME } from "@/lib/routes";
import { fetchSalesOnChain, readSalePayout } from "@/lib/soldOnChain";
import { fetchMarketPrice, isFilled, loadTrade, markTrade } from "@/lib/trade";
import { useCardNames } from "@/lib/useCardNames";
import { usePurchases } from "@/lib/usePurchases";
import { fetchCardInfo, useYours } from "@/lib/useYours";
import { buildSections, type YoursRow } from "@/lib/yoursSections";
import { saveShape } from "@/lib/yoursShape";
import { Button } from "./Button";
import { Num } from "./Num";
import { PackFace } from "./PackArt";
import { PendingPacks } from "./PendingPacks";
import { PmWalletPositions } from "./PmWalletPositions";
import { SiteHeader } from "./SiteHeader";
import { SoldRow } from "./SoldRow";
import { Tile } from "./Tile";
import { WalletCollect } from "./WalletCollect";
import { useWallet } from "./WalletContext";
import { YoursList } from "./YoursList";
import { SkeletonFromLastVisit, useListSizes } from "./YoursSizes";

const GRADE = /\b(PSA|BGS|CGC|SGC)\s*\d+(?:\.\d)?\b/i;

/**
 * The invitation of an empty Your Cards: the packs, one line and the way to them. A visitor with no wallet gets the same,
 * and a way to connect the wallet that holds their Cards.
 */
export function NoCards({ connect }: { connect?: () => void }) {
  return (
    <div className="cards-empty">
      <div className="empty-packs" aria-hidden="true">
        {[25, 50, 100].map((price) => (
          <PackFace
            key={price}
            className={`empty-pack empty-pack-${price}`}
            src={`/packs/pack-${price}.webp`}
            price={price}
          />
        ))}
      </div>
      <p className="empty-line">No Cards yet. Rip a pack to get your first.</p>
      <Button variant="primary" className="empty-cta" href={HOME}>
        Rip a pack
      </Button>
      {connect ? (
        <p className="empty-connect">
          Already have Cards?{" "}
          <Button variant="quiet" size="text" onClick={connect} aria-haspopup="dialog">
            Connect wallet
          </Button>
        </p>
      ) : null}
    </div>
  );
}

/** Your Cards, a screen of its own: totals, then each Card in the section for where it is: perp, prediction market, owned. */
export function CardsScreen() {
  const { wallet, restoring, openConnect } = useWallet();
  const { yours, error } = useYours(wallet?.address);
  const { purchases } = usePurchases(wallet?.address);
  // Cards the server delivered that the chain now shows with another owner (sold or moved elsewhere): no row from the pack.
  const [gone, setGone] = useState<string[]>([]);
  const delivered = (purchases ?? [])
    .flatMap((p) => (p.card?.final ? [`${p.card.address}:${p.updatedAt}`] : []))
    .join();
  useEffect(() => {
    const viewer = wallet?.address;
    if (!viewer || !delivered) return setGone([]);
    let live = true;
    void Promise.all(
      delivered.split(",").map(async (entry) => {
        const [card, at] = entry.split(":") as [string, string];
        try {
          const [info, loan] = await Promise.all([
            fetchCardInfo(address(card)),
            fetchLoanForCard(address(card)),
          ]);
          const left = leftTheWallet({
            wallet: viewer,
            owner: info.owner,
            loanPlayer: loan?.player,
            deliveredAgoMs: Date.now() - Number(at),
          });
          return left ? [card] : [];
        } catch {
          return []; // a failed read retires nothing
        }
      }),
    ).then((cards) => {
      if (live) setGone(cards.flat());
    });
    return () => {
      live = false;
    };
  }, [wallet?.address, delivered]);
  const [claimable, setClaimable] = useState(0n);
  const [prices, setPrices] = useState<Partial<Record<MarketKey, bigint>>>({});
  const [now, setNow] = useState(() => new Date());
  // Each prediction bet's profit or loss, read again every minute.
  const [betPnl, setBetPnl] = useState<Record<string, bigint>>({});
  /** Cards whose practice bet has won or lost: a result, not a position. */
  const [practiceDone, setPracticeDone] = useState<Record<string, boolean>>({});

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

  // The live price of each market with an open position, read again every 30 seconds.
  const marketsInUse = [
    ...new Set(
      (yours?.loans ?? [])
        .filter((l) => l.loan.state === "drawn")
        .flatMap((l) => {
          const trade = loadTrade(refOf(l.loan));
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

  // Each drawn Loan with a bet, as "card:loanNumber:drawnAt", so the effect below runs again only when that set changes.
  const betCards = (yours?.loans ?? [])
    .filter((l) => l.loan.state === "drawn" && loadBet(refOf(l.loan)) !== undefined)
    .map((l) => `${l.card.address}:${l.loan.loanNumber}:${l.loan.drawnAt}`)
    .sort()
    .join(",");
  // The bets' marks are read when the list opens, every minute, and again whenever the Player comes back to it (the tab shows
  // again, the window is focused), so the list and the Card the Player opens from it read the same marks. A read that finds no
  // figure removes the old one: nothing is shown rather than a stale number.
  useEffect(() => {
    if (!betCards) return;
    let cancelled = false;
    const read = async () => {
      for (const entry of betCards.split(",")) {
        const [card = "", loanNumber = "0", drawnAt = "0"] = entry.split(":");
        const stored = loadBet({ card, loanNumber: BigInt(loanNumber), drawnAt: BigInt(drawnAt) });
        if (!stored) continue;
        const r = await readBetState(stored);
        if (cancelled) return;
        const pnl = r.figures.pnlUsd;
        setBetPnl((c) => withBetMark(c, card, pnl));
        setPracticeDone((c) => ({ ...c, [card]: stored.kind === "stand-in" && betIsOver(r.state) }));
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

  // The bets whose Loan is closed (repaid, or the Card sold): nothing on the chain points to them, so they are found in what
  // this browser remembers and keep a row of their own until they are over.
  const owner = wallet?.address;
  const [walletSides, setWalletSides] = useState<{ owner: string; closed: ClosedSides }>();
  const loose: PlacedBet[] = useMemo(
    () =>
      owner && yours
        ? looseBets(
            listBets(owner),
            yours.loans.filter((l) => l.loan.state === "drawn").map((l) => refOf(l.loan)),
          )
        : [],
    [owner, yours],
  );
  const [looseReads, setLooseReads] = useState<Record<string, { read: BetRead; shown: boolean }>>({});
  const looseKeys = loose.map((b) => `${b.card}:${b.loanNumber}`).join(",");
  useEffect(() => {
    if (!looseKeys) return;
    let cancelled = false;
    let reading = false;
    // a bet that is over is not read again: nothing more will happen to it
    const over = new Set<string>();
    const read = async () => {
      if (reading) return; // the tab showing again and the window's focus both ask; one round at a time
      reading = true;
      try {
        for (const key of looseKeys.split(",")) {
          if (over.has(key)) continue;
          const [card = "", loanNumber = "0"] = key.split(":");
          const stored = loadBet({ card, loanNumber: BigInt(loanNumber) });
          if (!stored || stored.kind === "failed") continue;
          const r = await readBetState(stored);
          if (cancelled) return;
          if (betIsOver(r.state)) over.add(key);
          const shown = showsLooseBet(stored, r.state, BigInt(Math.floor(Date.now() / 1000)));
          setLooseReads((c) => ({ ...c, [key]: { read: r, shown } }));
          // the venue allows one keyless read in two seconds, and the open Loans' bets are read beside these
          if (!betIsOver(r.state)) await new Promise((resolve) => setTimeout(resolve, LIVE_READ_GAP_MS));
          if (cancelled) return;
        }
      } finally {
        reading = false;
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
  }, [looseKeys]);

  const rows: YoursRow[] = useMemo(() => {
    if (!yours) return [];
    const out: YoursRow[] = [];
    for (const item of yours.loans) {
      const value = item.buyback?.available ? item.buyback.price : item.loan.floor;
      const base = { card: item.card.address, name: item.card.name, imageUrl: item.card.imageUrl, value };
      const trade = item.loan.state === "drawn" ? loadTrade(refOf(item.loan)) : undefined;
      const bet = item.loan.state === "drawn" && !trade ? loadBet(refOf(item.loan)) : undefined;
      const pm = item.loan.state === "drawn" ? remembered(refOf(item.loan)) : null;
      if (pm) {
        out.push({
          ...base,
          kind: "bet",
          owed: item.loan.principal + item.loan.fee,
          deadline: item.loan.deadline,
          pnl: undefined,
          over:
            !!pm.claim || (walletSides?.owner === owner && !!walletSides?.closed[`${pm.market}:${pm.side}`]),
          question: pm.title,
          outcome: { label: pm.side.toUpperCase(), tone: outcomeTone(pm.side) },
        });
      } else if (bet && bet.kind !== "failed") {
        const sum = betSummary(bet);
        out.push({
          ...base,
          kind: "bet",
          pnl: betPnl[item.card.address],
          practiceResult: practiceDone[item.card.address] === true,
          owed: item.loan.principal + item.loan.fee,
          question: sum.title,
          outcome: betOutcome(bet),
          deadline: item.loan.deadline,
        });
      } else if (trade && isFilled(trade)) {
        // A closed trade shows its result (for a real one, what it gave back); an open one is marked at the live price.
        const pnl = tradeResult(trade) ?? markTrade(trade, prices[trade.market] ?? trade.entryPrice).pnl;
        out.push({
          ...base,
          kind: "perp",
          market: trade.market,
          pnl,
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
    const sales = owner ? readSold(browserStore(), owner) : [];
    for (const { ref, position } of owner ? positionsFor(owner) : []) {
      if (yours.loans.some((l) => l.loan.card === ref.card && l.loan.loanNumber === ref.loanNumber)) continue;
      const name =
        out.find((row) => row.card === ref.card)?.name ??
        sales.find((r) => r.card === ref.card)?.name ??
        "Prediction";
      const ended =
        walletSides?.owner === owner ? walletSides?.closed[`${position.market}:${position.side}`] : undefined;
      const over = !!position.claim || !!ended;
      if (!listsClosedPosition(position, over, Math.floor(Date.now() / 1000))) continue;
      out.push({
        kind: "loose-bet",
        ...ref,
        name,
        value: 0n,
        question: position.title,
        outcome: { label: position.side.toUpperCase(), tone: outcomeTone(position.side) },
        pnl: undefined,
        status: position.claim ? "Claimed" : (ended ?? "View position"),
        over,
      });
    }
    for (const bet of loose) {
      const seen = looseReads[`${bet.card}:${bet.loanNumber}`];
      // Not read yet: listed, with no figure. Read and over for days: no longer listed.
      if (seen && !seen.shown) continue;
      const held = out.find((r) => r.card === bet.card);
      const sale = sales.find((r) => r.card === bet.card);
      out.push({
        kind: "loose-bet",
        card: bet.card,
        loanNumber: bet.loanNumber,
        name: bet.cardName ?? held?.name ?? sale?.name ?? "Your Card",
        imageUrl: bet.cardImage ?? held?.imageUrl ?? sale?.imageUrl,
        value: 0n,
        question: betSummary(bet).title,
        outcome: betOutcome(bet),
        pnl: seen?.read.figures.pnlUsd ?? undefined,
        status: seen ? betStatusWord(seen.read.state) : "Reading",
        over: seen ? betIsOver(seen.read.state) : false,
      });
    }
    return out;
  }, [yours, prices, betPnl, practiceDone, loose, looseReads, owner, walletSides]);

  // The Bot's sales leave a trace on the chain (a Settle credits the Player's Claim account): read them once when the list
  // opens and keep them with the sales this browser made itself, so a sold Card is listed whoever sold it.
  const [, setSoldTick] = useState(0);
  useEffect(() => {
    if (!wallet) return;
    let cancelled = false;
    // A confirmed sale may have been left while its payout was unread. Its own signature can repair the row.
    const pending = readSold(browserStore(), wallet.address).filter(
      (sale) => sale.refund === undefined && sale.signature,
    );
    void Promise.all(pending.map((sale) => readSalePayout(sale, wallet.address))).then((amounts) => {
      if (!cancelled && amounts.some((amount) => amount !== undefined)) setSoldTick((n) => n + 1);
    });
    (async () => {
      const store = browserStore();
      let changed = false;
      for (const sale of await fetchSalesOnChain(address(wallet.address))) {
        if (soldRecord(store, wallet.address, sale.card)) continue;
        let name = "Your Card";
        let imageUrl: string | undefined;
        try {
          const info = await fetchCardInfo(address(sale.card), address(wallet.address));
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
    })().catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [wallet]);

  const nameOf = useCardNames(rows);
  const named = rows.map((r) => ({ ...r, name: nameOf(r.card, r.name) }));
  const { sections, totals } = buildSections(rows);
  const sold = wallet
    ? readSold(browserStore(), wallet.address).filter(
        // a bet that outlived its sold Card has a row of its own; it does not stand in for the sale
        (r) => !rows.some((row) => row.kind !== "loose-bet" && row.card === r.card),
      )
    : [];
  const nowSeconds = BigInt(Math.floor(now.getTime() / 1000));
  // What the list looked like, for the next visit's skeleton to draw the same sections and rows.
  const shape = yours ? [...sections.map((sec) => sec.rows.length), sold.length].join() : undefined;
  useEffect(() => {
    if (wallet && shape !== undefined)
      saveShape(browserStore(), wallet.address, shape.split(",").map(Number));
  }, [wallet, shape]);
  // And its measured heights at this width, kept up to date as Card pictures and names settle.
  const main = useRef<HTMLElement>(null);
  useListSizes(main, yours !== undefined ? wallet?.address : undefined);
  const positions = totals.positions;
  // What the server knows from this wallet's packs that no row here shows yet: a pack still opening, a Card just delivered.
  const shownCards = new Set<string>([
    ...rows.flatMap((r) => (r.kind === "loose-bet" ? [] : [r.card as string])),
    ...sold.map((r) => r.card),
    ...gone,
  ]);
  const fromPacks = wallet ? (
    <PendingPacks purchases={purchases ?? []} shown={shownCards} now={now.getTime()} />
  ) : null;
  const packsKnown = purchases !== undefined;
  const packsPending = (purchases ?? []).some(
    (p) => unfinishedPurchase(p) || (p.card && !shownCards.has(p.card.address)),
  );
  const positionsState = positionState(positions);

  return (
    <div className="page">
      <SiteHeader />
      <main className="cards-screen" ref={main}>
        <h1 className="terms-title">Your Cards</h1>
        {owner && <PmWalletPositions owner={owner} onRead={setWalletSides} />}
        {wallet && (
          <WalletCollect key={wallet.address} wallet={wallet} balance={claimable} refresh={refreshClaim} />
        )}
        {!wallet && restoring ? (
          <SkeletonFromLastVisit wallet={undefined} />
        ) : !wallet ? (
          <NoCards connect={openConnect} />
        ) : !yours ? (
          error ? (
            <>
              {/* what the server knows from this wallet's packs does not depend on the read that failed */}
              {fromPacks}
              <p className="muted" aria-live="polite">
                {error}
              </p>
            </>
          ) : (
            <SkeletonFromLastVisit wallet={wallet.address} />
          )
        ) : showsNoCards({ cards: rows.length, sold: sold.length, claimable }) && packsPending ? (
          fromPacks
        ) : showsNoCards({ cards: rows.length, sold: sold.length, claimable }) && !packsKnown ? (
          // no invitation to rip before the server has said whether a pack is still opening
          <SkeletonFromLastVisit wallet={wallet.address} />
        ) : showsNoCards({ cards: rows.length, sold: sold.length, claimable }) ? (
          <NoCards />
        ) : (
          <>
            <div className="stat-row totals3">
              <Tile label="Cards value" value={<Num value={formatCents(totals.cards)} />} />
              <Tile label="You owe" value={<Num value={formatOwedCents(totals.owed)} />} />
              <Tile
                label="Positions"
                tone={positionsState === "flat" ? undefined : positionsState}
                value={
                  rows.some(
                    (r) => (r.kind === "bet" || r.kind === "loose-bet") && r.pnl === undefined && !r.over,
                  )
                    ? "—"
                    : `${positionsState === "profit" ? "+" : positionsState === "loss" ? "\u2212" : ""}${cents(positions < 0n ? -positions : positions)}`
                }
              />
            </div>
            {fromPacks}
            <div className="content-in">
              <YoursList rows={named} now={nowSeconds} />
            </div>
            {sold.length > 0 ? (
              <section className="yours-section" aria-labelledby="sec-sold">
                <h2 id="sec-sold" className="yours-heading">
                  Sold<span className="yours-count">{sold.length}</span>
                </h2>
                <ul className="yours-card stagger">
                  {sold.map((r) => (
                    <SoldRow key={r.card} row={r} />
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
