"use client";

import { useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import { lazy, Suspense, useEffect, useMemo, useRef, useState } from "react";
import { unfinishedCheckout } from "@/lib/checkout/tokenJourney";
import { cardInfoRead, cardLoanRead, salesRead, useYours } from "@/lib/data/cards";
import { cardOriginsRead, tokenCheckoutsOfRead } from "@/lib/data/checkout";
import { usePurchases } from "@/lib/data/purchases";
import { tokenTickerRead } from "@/lib/data/tokenTicker";
import { useClaimBalance } from "@/lib/data/wallet";
import { emptyCardsInvite } from "@/lib/emptyCards";
import { showsNoCards } from "@/lib/giveUp";
import { browserStore, readSold, recordSold, soldRecord } from "@/lib/history";
import { refOf } from "@/lib/loanRef";
import type { MarketKey } from "@/lib/markets";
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
import { useHidden } from "./useHidden";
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

function LivePendingPacks(props: Omit<Parameters<typeof PendingPacks>[0], "now">) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);
  return <PendingPacks {...props} now={now} />;
}

function LiveYoursCollection(props: Omit<Parameters<typeof YoursCollection>[0], "now">) {
  const [nowSeconds, setNowSeconds] = useState(() => BigInt(Math.floor(Date.now() / 1000)));
  const hasCountdowns = props.rows.some(
    (r) => r.deadline !== undefined || (r.kind === "owned" && r.windowEndsAt !== undefined),
  );
  useEffect(() => {
    if (!hasCountdowns) return;
    const id = setInterval(() => setNowSeconds(BigInt(Math.floor(Date.now() / 1000))), 1000);
    return () => clearInterval(id);
  }, [hasCountdowns]);
  return <YoursCollection {...props} now={nowSeconds} />;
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

  const claim = useClaimBalance(viewer);
  const claimable = claim.claim ?? 0n;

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

  const owner = wallet?.address;
  const hidden = useHidden();

  const rows: YoursRow[] = useMemo(() => {
    if (!yours) return [];
    const out: YoursRow[] = [];
    for (const item of yours.loans) {
      const value = item.buyback?.available ? item.buyback.price : item.loan.floor;
      const base = { card: item.card.address, name: item.card.name, imageUrl: item.card.imageUrl, value };
      const trade = item.loan.state === "drawn" ? loadTrade(refOf(item.loan)) : undefined;
      if (trade && isFilled(trade)) {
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
    return out;
  }, [yours, collection, prices]);

  const [soldTick, setSoldTick] = useState(0);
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
      const missing = sales.filter((sale) => !soldRecord(store, wallet.address, sale.card));
      if (missing.length === 0) return;
      const infos = await Promise.all(
        missing.map((sale) => client.fetchQuery(cardInfoRead(sale.card, wallet.address)).catch(() => null)),
      );
      if (cancelled) return;
      for (const [i, sale] of missing.entries()) {
        const info = infos[i];
        recordSold(store, wallet.address, {
          card: sale.card,
          name: info?.name ?? "Your Card",
          imageUrl: info?.imageUrl,
          refund: sale.received.toString(),
          price: sale.price.toString(),
          at: sale.at,
          signature: sale.signature,
        });
      }
      setSoldTick((n) => n + 1);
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
  const soldKey = wallet ? `${wallet.address}:${soldTick}` : "";
  const soldCache = useRef<{ key: string; list: ReturnType<typeof readSold> } | undefined>(undefined);
  if (soldCache.current?.key !== soldKey) {
    soldCache.current = { key: soldKey, list: wallet ? readSold(browserStore(), wallet.address) : [] };
  }
  const storedSold = soldCache.current.list;
  const sold = useMemo(
    () => storedSold.filter((r) => !rows.some((row) => row.card === r.card)),
    [storedSold, rows],
  );
  const shape = yours
    ? collectionLayout(named, origins, runs, BigInt(Math.floor(Date.now() / 1000)))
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
    ...rows.map((r) => r.card),
    ...sold.map((r) => r.card),
    ...gone,
    ...unread,
  ]);
  const fromPacks =
    wallet && purchases?.length ? (
      <Suspense fallback={null}>
        <LivePendingPacks
          purchases={purchases}
          shown={shownCards}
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
        {owner && !hidden.includes("split") && <SplitSeats owner={owner} />}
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
          <LiveYoursCollection
            rows={named}
            origins={origins}
            tokens={tokens}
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
