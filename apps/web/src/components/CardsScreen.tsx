"use client";

import { useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import { lazy, Suspense, useEffect, useMemo, useRef, useState } from "react";
import { withBetMark } from "@/lib/betMarks";
import { unfinishedCheckout } from "@/lib/checkout/tokenJourney";
import { cardInfoRead, cardLoanRead, salesRead, useYours } from "@/lib/data/cards";
import { cardOriginsRead, tokenCheckoutsOfRead } from "@/lib/data/checkout";
import { useWalletHoldings } from "@/lib/data/positions";
import { usePurchases } from "@/lib/data/purchases";
import { tokenTickerRead } from "@/lib/data/tokenTicker";
import { useClaimBalance } from "@/lib/data/wallet";
import { emptyCardsInvite } from "@/lib/emptyCards";
import { showsNoCards } from "@/lib/giveUp";
import { browserStore, readSold, recordSold, soldRecord } from "@/lib/history";
import { refOf } from "@/lib/loanRef";
import { looseBets, showsLooseBet } from "@/lib/looseBets";
import type { MarketKey } from "@/lib/markets";
import { remembered } from "@/lib/pm/position";
import { type BetRead, readBetState } from "@/lib/predict/betRead";
import { LIVE_READ_GAP_MS } from "@/lib/predict/livePrices";
import { betOutcome, outcomeTone } from "@/lib/predict/outcome";
import { betIsOver } from "@/lib/predict/state";
import { betSummary, listBets, loadBet, type PlacedBet } from "@/lib/predict/store";
import { betStatusWord } from "@/lib/predict/words";
import { deliveredCard, deliveredRead, unfinishedPurchase } from "@/lib/purchaseWords";
import { tradeResult } from "@/lib/receiptText";
import { HOME } from "@/lib/routes";
import { readSalePayout } from "@/lib/salePayout";
import { fetchMarketPrice, isFilled, loadTrade, markTrade } from "@/lib/trade";
import { useCardNames } from "@/lib/useCardNames";
import { coveredByCheckout } from "@/lib/yoursBanners";
import { runsOf } from "@/lib/yoursRuns";
import type { YoursRow } from "@/lib/yoursSections";
import { saveShape } from "@/lib/yoursShape";
import { collectionLayout, type ShelfTokens } from "@/lib/yoursShelves";
import { Button } from "./Button";
import { CollectWhenDue } from "./CollectWhenDue";
import { EmptyCards, SoldHistoryChip } from "./EmptyCards";
import { PackFace } from "./PackArt";
import { SiteHeader } from "./SiteHeader";
import { SplitSeats } from "./SplitSeats";
import { UnfinishedCheckouts } from "./tokens/UnfinishedCheckouts";
import { useViewer } from "./useViewer";
import { useWallet } from "./WalletContext";
import { YoursCollection } from "./YoursCollection";

/** Loaded only while the wallet has a pack purchase to show: most visits have none. */
const PendingPacks = lazy(() => import("./PendingPacks").then((m) => ({ default: m.PendingPacks })));

import { SkeletonFromLastVisit, useListSizes } from "./YoursSizes";

const GRADE = /\b(PSA|BGS|CGC|SGC)\s*\d+(?:\.\d)?\b/i;

/** Your Cards with no wallet connected. */
export function NoCards({ connect }: { connect: () => void }) {
  return (
    <div className="cards-empty">
      <div className="empty-packs" aria-hidden="true">
        {[
          { place: "left", price: 25, category: "Pokémon" },
          { place: "centre", price: 5000, category: "One Piece" },
          { place: "right", price: 100, category: "Basketball" },
        ].map(({ place, price, category }) => (
          <PackFace
            key={place}
            className={`empty-pack empty-pack-${place}`}
            category={category}
            price={price}
          />
        ))}
      </div>
      <p className="empty-line">No Cards yet.</p>
      <Button variant="primary" className="empty-cta" href={HOME}>
        Find a token
      </Button>
      <p className="empty-connect">
        Already have Cards?{" "}
        <Button variant="quiet" size="text" onClick={connect} aria-haspopup="dialog">
          Connect wallet
        </Button>
      </p>
    </div>
  );
}

export function CardsScreen() {
  const { wallet, restoring, openConnect } = useWallet();
  const client = useQueryClient();
  // Read from the remembered address while the wallet comes back: the Cards are there when it does.
  const viewer = useViewer();
  const { yours, collection, error, fromLastVisit } = useYours(viewer, true);
  const { purchases } = usePurchases(wallet?.address);
  const deliveredCards = (purchases ?? []).flatMap((p) =>
    p.card?.final ? [{ card: p.card.address, at: Number(p.updatedAt) }] : [],
  );
  const deliveredInfo = useQueries({
    queries: deliveredCards.map((d) => ({ ...cardInfoRead(d.card), enabled: viewer !== undefined })),
  });
  const deliveredLoans = useQueries({
    queries: deliveredCards.map((d) => ({ ...cardLoanRead(d.card), enabled: viewer !== undefined })),
  });
  const [now, setNow] = useState(() => new Date());
  const [openedAt] = useState(() => Date.now());
  const delivered = viewer
    ? deliveredCards.flatMap((d, i) => {
        const info = deliveredInfo[i];
        const loan = deliveredLoans[i];
        if (!info || !loan) return [];
        const state = deliveredCard({
          wallet: viewer,
          deliveredAt: d.at,
          openedAt,
          read: deliveredRead(info, loan),
        });
        return [{ card: d.card, state }];
      })
    : [];
  const gone = delivered.flatMap((d) => (d.state === "left" ? [d.card] : []));
  /** Delivered Cards whose owner is still being read: listed nowhere until the chain says whose they are. */
  const unread = delivered.flatMap((d) => (d.state === "reading" ? [d.card] : []));
  const [prices, setPrices] = useState<Partial<Record<MarketKey, bigint>>>({});
  const [betPnl, setBetPnl] = useState<Record<string, bigint>>({});
  /** The Cards whose bet has been read at least once: a read may find no figure, and then nothing is shown. */
  const [betsRead, setBetsRead] = useState<Record<string, true>>({});
  const [practiceDone, setPracticeDone] = useState<Record<string, boolean>>({});

  const claim = useClaimBalance(viewer);
  const claimable = claim.claim ?? 0n;

  useEffect(() => {
    const id = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(id);
  }, []);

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

  const betCards = (yours?.loans ?? [])
    .filter((l) => l.loan.state === "drawn" && loadBet(refOf(l.loan)) !== undefined)
    .map((l) => `${l.card.address}:${l.loan.loanNumber}`)
    .sort()
    .join(",");
  useEffect(() => {
    if (!betCards) return;
    let cancelled = false;
    const read = async () => {
      for (const entry of betCards.split(",")) {
        const [card = "", loanNumber = "0"] = entry.split(":");
        const stored = loadBet({ card, loanNumber: BigInt(loanNumber) });
        if (!stored) continue;
        const r = await readBetState(stored);
        if (cancelled) return;
        const pnl = r.figures.pnlUsd;
        setBetPnl((c) => withBetMark(c, card, pnl));
        setBetsRead((c) => (c[card] ? c : { ...c, [card]: true }));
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

  const owner = wallet?.address;
  const hasMarketLoan = yours?.loans.some(
    (item) => item.loan.state === "drawn" && remembered(refOf(item.loan)),
  );
  const holdings = useWalletHoldings(hasMarketLoan ? owner : undefined);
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
    const over = new Set<string>();
    const read = async () => {
      if (reading) return;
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
          reading: false,
          over: !!pm.claim || !!holdings?.closed[`${pm.market}:${pm.side}`],
          question: pm.title,
          outcome: { label: pm.side.toUpperCase(), tone: outcomeTone(pm.side) },
        });
      } else if (bet && bet.kind !== "failed") {
        const sum = betSummary(bet);
        out.push({
          ...base,
          kind: "bet",
          pnl: betPnl[item.card.address],
          reading: !betsRead[item.card.address],
          practiceResult: practiceDone[item.card.address] === true,
          owed: item.loan.principal + item.loan.fee,
          question: sum.title,
          outcome: betOutcome(bet),
          deadline: item.loan.deadline,
        });
      } else if (trade && isFilled(trade)) {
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
        const held = item.loan.state !== "drawn";
        out.push({
          ...base,
          kind: "owned",
          borrowable: held && item.buyback?.available && item.card.borrowable,
          status: held ? "Held, nothing borrowed" : "On loan",
          ...(held ? {} : { owed: item.loan.principal + item.loan.fee, deadline: item.loan.deadline }),
          grade: GRADE.exec(item.card.name)?.[0],
          windowEndsAt: held && item.buyback?.available ? item.buyback.expiresAt : undefined,
        });
      }
    }
    for (const { asset, imageUrl, offer } of collection) {
      out.push({
        kind: "owned",
        card: asset.address,
        name: asset.name,
        imageUrl,
        value: offer?.available ? offer.price : 0n,
        unpriced: !offer?.available,
        borrowable: asset.borrowable && offer?.available,
        grade: GRADE.exec(asset.name)?.[0],
        windowEndsAt: offer?.available ? offer.expiresAt : undefined,
      });
    }
    const sales = owner ? readSold(browserStore(), owner) : [];
    for (const bet of loose) {
      const seen = looseReads[`${bet.card}:${bet.loanNumber}`];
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
        reading: !seen,
        status: seen ? betStatusWord(seen.read.state) : "Reading",
        over: seen ? betIsOver(seen.read.state) : false,
      });
    }
    return out;
  }, [yours, collection, prices, betPnl, betsRead, practiceDone, loose, looseReads, owner, holdings]);

  const [, setSoldTick] = useState(0);
  useEffect(() => {
    if (!wallet) return;
    let cancelled = false;
    const pending = readSold(browserStore(), wallet.address).filter(
      (sale) => sale.refund === undefined && sale.signature,
    );
    void Promise.all(pending.map((sale) => readSalePayout(sale, wallet.address))).then((amounts) => {
      if (!cancelled && amounts.some((amount) => amount !== undefined)) setSoldTick((n) => n + 1);
    });
    return () => {
      cancelled = true;
    };
  }, [wallet]);
  const salesQuery = useQuery(salesRead(viewer));
  const sales = salesQuery.data;
  useEffect(() => {
    if (!wallet || !sales) return;
    let cancelled = false;
    (async () => {
      const store = browserStore();
      let changed = false;
      for (const sale of sales) {
        if (soldRecord(store, wallet.address, sale.card)) continue;
        let name = "Your Card";
        let imageUrl: string | undefined;
        try {
          const info = await client.fetchQuery(cardInfoRead(sale.card, wallet.address));
          name = info.name;
          imageUrl = info.imageUrl;
        } catch {}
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
  }, [wallet, sales, client]);

  const runs = runsOf(
    purchases ?? [],
    (yours?.loans ?? [])
      .filter((l) => l.loan.state === "drawn")
      .map((l) => ({ card: l.card.address, loanNumber: l.loan.loanNumber })),
  );
  const nameOf = useCardNames(rows);
  const named = rows.map((r) => ({ ...r, name: nameOf(r.card, r.name) }));
  const originsQuery = useQuery(cardOriginsRead(viewer));
  const originList = originsQuery.data;
  const origins = useMemo(
    () => originList && new Map(originList.flatMap((o) => (o.token ? [[o.card, o.token] as const] : []))),
    [originList],
  );
  const mints = [...new Set(origins?.values())].sort();
  const tickers = useQueries({ queries: mints.map((mint) => tokenTickerRead(mint)) });
  const tokens: ShelfTokens = Object.fromEntries(
    mints.flatMap((mint, i) => {
      const t = tickers[i]?.data;
      return t ? [[mint, { name: t.name, symbol: t.symbol, image: t.image, priceUsd: t.priceUsd }]] : [];
    }),
  );
  const { data: checkouts, isPending: readingCheckouts } = useQuery(tokenCheckoutsOfRead(wallet?.address));
  const sold = wallet
    ? readSold(browserStore(), wallet.address).filter(
        (r) => !rows.some((row) => row.kind !== "loose-bet" && row.card === r.card),
      )
    : [];
  const nowSeconds = BigInt(Math.floor(now.getTime() / 1000));
  const shape = yours
    ? collectionLayout(named, origins, runs, nowSeconds)
        .shelves.map((shelf) => shelf.cards.length)
        .join()
    : undefined;
  useEffect(() => {
    if (wallet && shape !== undefined)
      saveShape(browserStore(), wallet.address, shape === "" ? [] : shape.split(",").map(Number));
  }, [wallet, shape]);
  const main = useRef<HTMLElement>(null);
  useListSizes(main, yours !== undefined ? wallet?.address : undefined);
  const shownCards = new Set<string>([
    ...rows.flatMap((r) => (r.kind === "loose-bet" ? [] : [r.card as string])),
    ...sold.map((r) => r.card),
    ...gone,
    ...unread,
  ]);
  const fromPacks =
    wallet && purchases?.length ? (
      <Suspense fallback={null}>
        <PendingPacks
          purchases={purchases}
          shown={shownCards}
          now={now.getTime()}
          covered={(p) => coveredByCheckout(checkouts ?? [], p)}
        />
      </Suspense>
    ) : null;
  const packsKnown = purchases !== undefined && !readingCheckouts && unread.length === 0;
  const nothingElseToShow = showsNoCards({ cards: rows.length, sold: sold.length, claimable });
  const banners = wallet ? <UnfinishedCheckouts wallet={wallet.address} /> : null;
  const packsPending =
    checkouts?.some(unfinishedCheckout) ||
    (purchases ?? []).some((p) => unfinishedPurchase(p) || (p.card && !shownCards.has(p.card.address)));

  const showEmpty = rows.length === 0 && packsKnown && !packsPending;
  // The invitation names what she sold and the token she last ripped: it waits for both, so its words never change.
  const emptyReading =
    rows.length === 0 && (salesQuery.isLoading || originsQuery.isLoading || tickers.some((t) => t.isLoading));
  const emptyShown = viewer !== undefined && yours !== undefined && showEmpty && !emptyReading;
  const collectionShown = viewer !== undefined && yours !== undefined && !nothingElseToShow && !showEmpty;
  return (
    <div className="page">
      <SiteHeader />
      <main className="cards-screen" ref={main}>
        <div className="cards-head">
          <h1 className="screen-title">Your Cards</h1>
          {viewer !== undefined && <SoldHistoryChip key={viewer} sold={sold} shown={emptyShown} />}
        </div>
        {owner && <SplitSeats owner={owner} />}
        {!collectionShown && yours !== undefined && banners}
        {wallet && (
          <CollectWhenDue key={wallet.address} wallet={wallet} balance={claimable} refresh={claim.refresh} />
        )}
        {!viewer && restoring ? (
          <SkeletonFromLastVisit wallet={undefined} banners={banners} />
        ) : !viewer ? (
          <NoCards connect={openConnect} />
        ) : !yours ? (
          error ? (
            <>
              {banners}
              {fromPacks}
              <p className="muted" aria-live="polite">
                {error}
              </p>
            </>
          ) : (
            <SkeletonFromLastVisit wallet={viewer} banners={banners} />
          )
        ) : nothingElseToShow && packsPending ? (
          fromPacks
        ) : nothingElseToShow && !packsKnown ? (
          <SkeletonFromLastVisit wallet={viewer} />
        ) : showEmpty && emptyReading ? (
          <SkeletonFromLastVisit wallet={viewer} />
        ) : showEmpty ? (
          <EmptyCards
            invite={emptyCardsInvite({
              heldBefore: Math.max(sold.length, sales?.length ?? 0) + gone.length,
              origins: originList,
              tokens,
            })}
          />
        ) : (
          <YoursCollection
            rows={named}
            origins={origins}
            tokens={tokens}
            now={nowSeconds}
            runs={runs}
            sold={sold}
            wallet={viewer}
            fromLastVisit={fromLastVisit}
            banners={
              <>
                {banners}
                {fromPacks}
              </>
            }
          />
        )}
      </main>
    </div>
  );
}
