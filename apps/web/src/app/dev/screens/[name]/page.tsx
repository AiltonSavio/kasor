"use client";

const DEV_SIGNATURE =
  "5UJFX1VSSLjxeSSTcEZdnuRgDY8S9BJa6eLRbFZ6oaZ8mMvMbTPA7G6m7M3f1s8S66D4he39WQa8SSGsvibdcV72";

import { address } from "@solana/kit";
import { QueryClientProvider } from "@tanstack/react-query";
import { notFound, useRouter, useSearchParams } from "next/navigation";
import { type ReactNode, use, useEffect, useRef, useState } from "react";
import { Editor } from "@/app/token-pack/preview/Editor";
import { App } from "@/components/App";
import { BetConfirm } from "@/components/BetConfirm";
import { BetPositionView } from "@/components/BetScreen";
import { BetSheet } from "@/components/BetSheet";
import { Button } from "@/components/Button";
import { borrowWords, type WaitingState } from "@/components/borrowWords";
import { CardData } from "@/components/CardData";
import { NoCards } from "@/components/CardsScreen";
import { CardWait } from "@/components/CardWait";
import { EmptyCards, SoldHistoryChip } from "@/components/EmptyCards";
import { HeldCard } from "@/components/HeldCard";
import { MarketPanel } from "@/components/MarketPanel";
import { MarketView } from "@/components/MarketScreen";
import { OwnedScreen } from "@/components/OwnedScreen";
import { PackArt } from "@/components/PackArt";
import { PackDetailScreen } from "@/components/PackDetailScreen";
import { PackScreen } from "@/components/PackScreen";
import { PacksSkeleton } from "@/components/PackSkeletons";
import { PendingPacks } from "@/components/PendingPacks";
import { PositionCard } from "@/components/PositionCard";
import { NoPositions, PositionGroups, PositionsSkeleton, YourPositions } from "@/components/PositionsScreen";
import {
  MarketFeed,
  MarketsSkeleton,
  PredictionsHead,
  type PredictionsView,
} from "@/components/PredictionsBoard";
import { useRip } from "@/components/RipProvider";
import { RarityEffect } from "@/components/rip3d/Rip3D";
import { SaleConfirm } from "@/components/SaleConfirm";
import { ScreenUnderWait } from "@/components/ScreenUnderWait";
import { ShareCardButton } from "@/components/ShareCardButton";
import { ShareNotice } from "@/components/ShareNotice";
import { SimulatedPositionCard } from "@/components/SimulatedPositionCard";
import { SiteHeader } from "@/components/SiteHeader";
import {
  CardScreenSkeleton,
  ChartSkeleton,
  GridSkeleton,
  SoldSkeleton,
  YoursSkeleton,
} from "@/components/Skeletons";
import { SoldView } from "@/components/SoldView";
import { SweepText } from "@/components/SweepText";
import { AnyTokenLine, TokenPaySheet } from "@/components/TokenPaySheet";
import { type TradeSelection, TradeTicket } from "@/components/TradeTicket";
import type { BetFunding } from "@/components/useBet";
import { useWallet } from "@/components/WalletContext";
import { YoursBanner } from "@/components/YoursBanner";
import { YoursCollection } from "@/components/YoursCollection";
import { SkeletonFromLastVisit, useListSizes } from "@/components/YoursSizes";
import { PLAIN } from "@/lib/attestMessages";
import { SPEC_LIMITS } from "@/lib/borrow";
import type { About } from "@/lib/borrowSession/session";
import type { CustodyQuote } from "@/lib/cc";
import { unfinishedCheckout } from "@/lib/checkout/tokenJourney";
import { cardDataRead } from "@/lib/data/cards";
import { newDataClient } from "@/lib/data/client";
import { loanLimitsRead } from "@/lib/data/limits";
import { usePackList } from "@/lib/data/packs";
import { emptyCardsInvite } from "@/lib/emptyCards";
import { COLLECTOR_TROUBLE } from "@/lib/errorWords";
import type { Reveal } from "@/lib/flow";
import { refusalMessage } from "@/lib/flow";
import { BET_MOVED } from "@/lib/followUps/pm";
import type { SoldRecord } from "@/lib/history";
import { browserStore } from "@/lib/history";
import { answerFetch, type FixtureMarkets, type HomeFixture, homeFixtureAnswer } from "@/lib/homeFixture";
import { rememberPack } from "@/lib/lastPack";
import { chipsFor } from "@/lib/packFilter";
import type { PaySource } from "@/lib/packSplit/pay";
import { accentFor, CATEGORIES, categoryOf, MIXED, type Pack, packName, TIER_KEYS } from "@/lib/packs";
import { OPEN_WINDOW_MS, REFUND_BY_MS } from "@/lib/packWait";
import type { BetCard } from "@/lib/pm/borrowToBet";
import {
  HOME_MARKETS,
  LIST_MARKETS,
  PM_NOW,
  pmMarket,
  WORLD_LIST_MARKETS,
  WORLD_SPURS,
} from "@/lib/pm/fixtureMarkets";
import { historyOf, type Trade } from "@/lib/pm/history";
import { yesPrice } from "@/lib/pm/market";
import { buildTitle } from "@/lib/pm/rules";
import type { HeldWorldBet } from "@/lib/pm/worldBets";
import { POUCH_PRICES } from "@/lib/pouches";
import { SCENE_CATEGORIES } from "@/lib/pouchFace";
import { devChoices, devUpDown } from "@/lib/predict/devData";
import type { StoredBet } from "@/lib/predict/store";
import { TIERS, tierStyle } from "@/lib/rarity";
import { CONNECTION_LOST, GENERIC_FAILURE, NETWORK_BUSY } from "@/lib/rpcRetry";
import { type RunEvent, type RunKind, runReduce, startRun } from "@/lib/runWait";
import { saleOffer } from "@/lib/sale";
import { closedFacts, venueOf } from "@/lib/shareCard";
import { RUN_STEP_WORDS } from "@/lib/stepWords";
import type { SimulatedTrade } from "@/lib/trade";
import { DEMO_WALLET_NAME } from "@/lib/wallet/names";
import type { AppWallet } from "@/lib/wallet/types";
import type { Run } from "@/lib/yoursRuns";
import type { OwnedRow, YoursRow } from "@/lib/yoursSections";
import { saveShape } from "@/lib/yoursShape";
import homeOnePiece from "../../../../../test/fixtures/home/onepiece_50.json";
import homePacks from "../../../../../test/fixtures/home/packs.json";
import { STATES as TOKEN_PAY } from "../../../../../test/fixtures/token-pay";
import { betRow, longRow, owned, shortRow } from "../../../../../test/fixtures/yours-rows";
import { HERON, PUNCH, SOLD_FOX, TOKEN_NOW, TOKENS, TWELVE } from "../../../../../test/fixtures/yours-token";
import { Connected, EntryFixture, PagesFixture, studioDesign } from "../../creator-fixtures";
import { YoursLoad } from "../../YoursLoad";
import { CARD_CHECKOUT_FIXTURES, CardCheckoutFixture } from "./card-checkout-fixtures";
import { fixtureCardAddress, screenFixtureAnswer } from "./fixtureReads";
import { PACK_OR_PUMP_FIXTURES, PackOrPumpFixture } from "./pack-or-pump-fixtures";
import { isRibbonFixture, RibbonFixture } from "./ribbon-fixtures";
import { isSplitFixture, SplitFixture } from "./split-fixtures";

const reveal: Reveal = {
  packType: "onepiece_50",
  buyback: 51_000_000n,
  buybackEndsAt: new Date(Date.now() + 3 * 86_400_000),
  card: {
    address: fixtureCardAddress,
    name: "2023 #080 Slowbro PSA 10 Japanese Sv2a-Pokemon Card 151",
    imageUrl: "/slab-glimmer-otter.webp",
    insuredValue: 60,
    rarity: "Common",
  },
};

/** Keep the delivered picture, name and grade together even when the live record changes. */
const otter = { ...reveal, card: { ...reveal.card, name: "Glimmer Otter", insuredValue: 35 } };
/** Pulled Uncommon at $70 and sold back at the pack's 85% of that, while its public record says $250, the Epic range. */
const recordedHigher = {
  reveal: {
    ...otter,
    buyback: 59_500_000n,
    card: {
      ...otter.card,
      address: "OwnedRarity1111111111111111111111111111111",
      insuredValue: 70,
      rarity: "Uncommon",
    },
  } satisfies Reveal,
  recorded: 250,
};
function InspectionFixture({
  children,
  reveal = otter,
  recorded = reveal.card.insuredValue,
}: {
  children: ReactNode;
  reveal?: Reveal;
  recorded?: number;
}) {
  const [client] = useState(() => {
    const cache = newDataClient();
    cache.setQueryData(cardDataRead(reveal.card.address).queryKey, () => ({
      facts: [{ label: "Grade", value: "GEM MT 10", source: "Fixture" }],
      insuredValue: recorded,
    }));
    cache.setQueryData(loanLimitsRead().queryKey, {
      limits: { ...SPEC_LIMITS, maxDrawBps: 9000 },
      source: "chain",
    });
    return cache;
  });
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

const LONGEST_PACK_PAGE_ERROR = [CONNECTION_LOST, NETWORK_BUSY, COLLECTOR_TROUBLE, GENERIC_FAILURE].reduce(
  (a, b) => (b.length > a.length ? b : a),
);

if (typeof window !== "undefined" && !(window as { __fixturePackFetch?: boolean }).__fixturePackFetch) {
  (window as { __fixturePackFetch?: boolean }).__fixturePackFetch = true;
  answerFetch((url) => {
    if (url.includes("/api/packs/dev_fixture_pack") && !url.includes("?")) {
      return { json: { cards: [], pulls: [] } };
    }
    if (url.includes("dev_fixture_pack")) {
      const contents = location.pathname === "/dev/screens/pack-page" ? PACK_PAGE_CONTENTS : {};
      return homeFixtureAnswer(url, { packs: [], contents, markets: { state: "none" } });
    }
    return screenFixtureAnswer(location.pathname, url);
  });
}

const pack: Pack = {
  code: "onepiece_50",
  name: packName({ code: "onepiece_50", category: categoryOf("onepiece_50"), price: 50 }),
  category: categoryOf("onepiece_50"),
  price: 50,
  buybackPct: 85,
  isPublic: true,
  tiers: [
    { key: "common", odds: 0.8, from: 30, to: 60 },
    { key: "uncommon", odds: 0.15, from: 60, to: 110 },
    { key: "rare", odds: 0.04, from: 110, to: 250 },
    { key: "epic", odds: 0.01, from: 250, to: 5001 },
  ],
} as Pack;

function ownedInEveryState(now: Date): OwnedRow[] {
  const after = (secs: number) => new Date(now.getTime() + secs * 1000);
  return [
    {
      ...owned,
      card: "OwnedPlenty11111111111111111111111111111111",
      windowEndsAt: after(29 * 86_400 + 23 * 3600 + 60),
    },
    {
      ...owned,
      card: "OwnedClose111111111111111111111111111111111",
      name: "Ember Fox PSA 10",
      grade: "PSA 10",
      imageUrl: "/slab-fox.webp",
      windowEndsAt: after(2 * 86_400 + 4 * 3600 + 60),
    },
    {
      ...owned,
      card: "OwnedLast1111111111111111111111111111111111",
      grade: "CGC 9",
      windowEndsAt: after(5 * 3600 + 42 * 60 + 10),
    },
    {
      ...owned,
      card: "OwnedEnded111111111111111111111111111111111",
      grade: "PSA 7",
      windowEndsAt: after(-3600),
    },
  ];
}

const devBet: StoredBet = {
  kind: "stand-in",
  card: "LooseBetCard1111111111111111111111111111111",
  loanNumber: 3n,
  owner: "4swUjH2vW5yQxVv9bW6mY1bP6C3mQ1Ea2R7x8Z5TKWhR",
  title: "Bitcoin Up or Down - November 26, 7:40PM-7:45PM ET",
  label: "Down",
  amount: 5_000_000n,
  bet: {
    simulated: true,
    marketId: "m",
    isYes: true,
    placedAt: 0n,
    fillsAt: 0n,
    closeTime: 0n,
    priceUsd: 460_000n,
    contractsMicro: 10_830_000n,
    costMicro: 4_980_000n,
    feeMicro: 130_000n,
    claimedAt: 0n,
  },
  resolvedAt: 0n,
  result: "yes",
};

const PM_MARKETS = [
  pmMarket(
    "So11111111111111111111111111111111111111112",
    buildTitle({ kind: "volume", day: "2026-11-27", threshold: 50000 }),
    12 * 3600,
  ),
  pmMarket("fixture-count", buildTitle({ kind: "count", day: "2026-11-27", threshold: 900 }), 12 * 3600),
];

function PmTicketFixture({ list, gap, busy = false }: { list?: boolean; gap?: boolean; busy?: boolean }) {
  const [selection, onSelect] = useState<TradeSelection>(
    list ? { tab: "predictions" } : { tab: "predictions", market: PM_MARKETS[0]?.market, side: "yes" },
  );
  return (
    <TradeTicket
      reveal={{
        ...reveal,
        buyback: 26_350_000n,
        buybackEndsAt: new Date((PM_NOW + (gap ? 14 : 12) * 3600) * 1000),
      }}
      limits={SPEC_LIMITS}
      busy={busy}
      error={undefined}
      onBorrow={() => {}}
      onBack={() => {}}
      pmFixture={{
        markets: gap ? PM_MARKETS.slice(0, 2) : PM_MARKETS,
        now: BigInt(PM_NOW),
        history: historyOf(FIXTURE_TRADES, {
          start: PM_NOW - 4 * 3600,
          seed: 0.5,
          now: { at: PM_NOW, yes: PM_MARKETS[0] ? yesPrice(PM_MARKETS[0], PM_NOW) : 0.5 },
        }),
        ...(gap ? { network: "mainnet" as const } : {}),
      }}
      selection={selection}
      onSelect={onSelect}
    />
  );
}

/** Rip again on the Borrow sheet, for a Card pulled from the $25 Pokémon pack. */
function RipTicketFixture({ buyback, walletUsdc }: { buyback: bigint; walletUsdc: bigint }) {
  const [selection, onSelect] = useState<TradeSelection>({ tab: "rip" });
  return (
    <TradeTicket
      reveal={{
        ...reveal,
        packType: "pokemon_25",
        buyback,
        buybackEndsAt: new Date((PM_NOW + 48 * 3600) * 1000),
      }}
      limits={SPEC_LIMITS}
      busy={false}
      error={undefined}
      onBorrow={() => {}}
      onBack={() => {}}
      preview={{ tab: "rip", feed: "ready", choices: [], now: BigInt(PM_NOW) }}
      ripFixture={{ packs: HOME_PACKS, walletUsdc }}
      selection={selection}
      onSelect={onSelect}
    />
  );
}

const FIXTURE_POSITIONS = [
  {
    market: "fixture-280",
    title: buildTitle({ kind: "count", day: "2026-11-26", threshold: 280 }),
    side: "yes" as const,
    winner: 1,
    read: {
      title: "Packs bought on 2026-11-26 UTC: more than 280?",
      amount: 24_390_000,
      worth: 24_390_000,
      winner: 1,
      end: PM_NOW - 3600,
    },
  },
  {
    market: "fixture-300",
    title: buildTitle({ kind: "count", day: "2026-11-27", threshold: 300 }),
    side: "no" as const,
    winner: 0,
    read: {
      title: "Packs bought on 2026-11-27 UTC: more than 300?",
      amount: 16_950_000,
      worth: 3_220_000,
      winner: 0,
      end: PM_NOW + 12 * 3600,
    },
  },
  {
    market: "fixture-250k",
    title: buildTitle({ kind: "volume", day: "2026-11-27", threshold: 250000 }),
    side: "yes" as const,
    winner: 0,
    loan: { card: reveal.card.address, loanNumber: 2n },
    read: {
      title: "Pack sales on 2026-11-27 UTC above $250000?",
      amount: 17_030_000,
      worth: 9_060_000,
      winner: 0,
      end: PM_NOW + 11 * 3600 + 46 * 60,
    },
  },
];

const worldBet = (
  market: string,
  title: string,
  kind: "nba" | "crypto",
  side: "yes" | "no",
  winner: number,
  end: number,
  entry: bigint,
): HeldWorldBet => ({
  outside: true,
  market,
  marketId: market.slice(6),
  title,
  kind,
  side,
  winner,
  won: winner !== 0 && (winner === 1) === (side === "yes"),
  end,
  shares: 17_240_000n,
  spent: 10_000_000n,
  entry,
  placedAt: BigInt(PM_NOW - 3600),
});

const FIXTURE_WORLD_BETS: HeldWorldBet[] = [
  worldBet(
    "world:fixture-spurs-0",
    "Will the Spurs beat the Pelicans?",
    "nba",
    "yes",
    0,
    PM_NOW + 190_000,
    580_000n,
  ),
  worldBet(
    "world:fixture-lakers-0",
    "Will the Lakers beat the Thunder?",
    "nba",
    "no",
    2,
    PM_NOW - 7200,
    520_000n,
  ),
];

const WORLD_NOW: Record<string, { yes: number; no: number }> = {
  "world:fixture-spurs-0": { yes: 610_000, no: 400_000 },
};

function FixturePositionCard({
  position,
  lead,
}: {
  position: (typeof FIXTURE_POSITIONS)[number];
  lead?: boolean;
}) {
  return (
    <PositionCard
      key={position.market}
      market={position.market}
      title={position.title}
      side={position.side}
      now={PM_NOW}
      read={position.read}
      busy={false}
      canClaim
      onClaim={() => {}}
      loan={"loan" in position ? position.loan : undefined}
      lead={lead}
    />
  );
}

function FixtureYourBet({ only, closed }: { only: string; closed?: boolean }) {
  const rows = FIXTURE_POSITIONS.filter((r) => r.market === only).map((r) =>
    closed ? { ...r, winner: 2, read: { ...r.read, winner: 2, end: PM_NOW - 600, worth: r.read.amount } } : r,
  );
  if (rows.length === 0) return null;
  return (
    <section className="pos-section" aria-labelledby="pos-heading">
      <h2 id="pos-heading" className="predict-heading">
        Your bet
      </h2>
      <ul className="pb-list pos-list">
        {rows.map((r) => (
          <FixturePositionCard key={r.market} position={r} />
        ))}
      </ul>
    </section>
  );
}

function PredictionsFixture({
  opened,
  markets = "list",
  positions = "list",
}: {
  opened: PredictionsView;
  markets?: "list" | "loading" | "none" | "world";
  positions?: "list" | "none" | "loading" | "no-wallet" | "world";
}) {
  const [view, setView] = useState(opened);
  return (
    <div className="page">
      <SiteHeader />
      <main className="cards-screen predictions-screen">
        <PredictionsHead view={view} positions={positions === "list" ? 2 : undefined} onView={setView} />
        {view === "markets" ? (
          markets === "loading" ? (
            <MarketsSkeleton />
          ) : (
            <MarketFeed
              fixture={{
                markets: markets === "none" ? [] : markets === "world" ? WORLD_LIST_MARKETS : LIST_MARKETS,
                now: PM_NOW,
              }}
            />
          )
        ) : positions === "no-wallet" ? (
          <YourPositions owner={undefined} restoring={false} holdings={undefined} connect={() => {}} />
        ) : positions === "loading" ? (
          <PositionsSkeleton />
        ) : positions === "none" ? (
          <NoPositions />
        ) : positions === "world" ? (
          <PositionGroups
            held={[...FIXTURE_WORLD_BETS, ...FIXTURE_POSITIONS]}
            card={(p, lead) =>
              "outside" in p ? (
                <SimulatedPositionCard
                  key={p.market + p.side}
                  bet={p}
                  lead={lead}
                  priceNow={WORLD_NOW[p.market]}
                />
              ) : (
                <FixturePositionCard key={p.market} position={p} lead={lead} />
              )
            }
          />
        ) : (
          <PositionGroups
            held={FIXTURE_POSITIONS}
            card={(p, lead) => <FixturePositionCard key={p.market} position={p} lead={lead} />}
          />
        )}
      </main>
    </div>
  );
}

const FIXTURE_TRADES: Trade[] = [
  [-10_800, "yes", 5_000_000, 0.53, "7xKpQ2b7M1aT8yW3cVnR5dS9fG4hJ6kL0pZx3mQa"],
  [-9_000, "yes", 12_000_000, 0.6, "RghiL4nB8vC2xZ5mQ1wE7rT3yU9iO6pAs0dFAidu"],
  [-7_200, "no", 8_000_000, 0.55, "9mNBq3Lk7Jh2Gf5Ds8Ap1Zx4Cv6Bn0Mq9Wr3eZ1k"],
  [-5_400, "yes", 15_000_000, 0.66, "7xKpQ2b7M1aT8yW3cVnR5dS9fG4hJ6kL0pZx3mQa"],
  [-3_000, "yes", 10_000_000, 0.73, "4tYu8Io2Pa6Sd3Fg7Hj1Kl5Zx9Cv0Bn4Mq8We2Rr"],
  [-900, "yes", 6_000_000, 0.79, "RghiL4nB8vC2xZ5mQ1wE7rT3yU9iO6pAs0dFAidu"],
].map(([dt, side, usdc, yes, trader]) => ({
  signature: `fixture${dt}`,
  at: PM_NOW + Number(dt),
  trader: String(trader),
  side: side as "yes" | "no",
  kind: "buy" as const,
  usdc: Number(usdc),
  shares: Number(usdc) * 1.4,
  yes: Number(yes),
}));

const FIXTURE_BET_CARDS: BetCard[] = [
  {
    reveal: {
      ...reveal,
      buyback: 35_700_000n,
      card: {
        ...reveal.card,
        address: "FixturePikachu1111111111111111111111111111",
        name: "2019 #33 Pikachu & Zekrom GX PSA 9 Sun & Moon Team Up",
      },
    },
    range: { min: 5_000_000n, max: 32_130_000n },
    deadline: BigInt(PM_NOW + 66 * 3600),
  },
  {
    reveal: {
      ...reveal,
      buyback: 11_900_000n,
      card: {
        ...reveal.card,
        address: "FixtureGoldeen1111111111111111111111111111",
        name: "2000 #30 Misty's Goldeen PSA 9 Gym Heroes",
      },
    },
    range: { min: 5_000_000n, max: 10_710_000n },
    deadline: BigInt(PM_NOW + 66 * 3600),
  },
];

function useFixtureFunding(on: boolean, startWith: "card" | "wallet"): BetFunding | undefined {
  const [source, setSource] = useState<PaySource>(
    startWith === "card"
      ? { kind: "card", card: FIXTURE_BET_CARDS[0]?.reveal.card.address ?? "" }
      : { kind: "wallet" },
  );
  if (!on) return undefined;
  return {
    cards: FIXTURE_BET_CARDS,
    chosen:
      source.kind === "card"
        ? FIXTURE_BET_CARDS.find((c) => c.reveal.card.address === source.card)
        : undefined,
    pick: setSource,
    limits: SPEC_LIMITS,
    borrow: () => {},
  };
}

function MarketFixture({
  view,
}: {
  view: "open" | "closed" | "sheet" | "short" | "card" | "wallet" | "reading" | "world" | "world-sheet";
}) {
  const [sheet, setSheet] = useState<{ side: "yes" | "no"; open: boolean } | undefined>(
    view === "open" || view === "closed" || view === "world" ? undefined : { side: "yes", open: true },
  );
  const funding = useFixtureFunding(
    view === "card" || view === "wallet",
    view === "card" ? "card" : "wallet",
  );
  const [panelSide, setPanelSide] = useState<"yes" | "no">("yes");
  const close = () => setSheet((s) => s && { ...s, open: false });
  const outside = view === "world" || view === "world-sheet";
  const market = outside ? WORLD_SPURS : LIST_MARKETS[1];
  if (!market) return null;
  const history = outside
    ? undefined
    : historyOf(FIXTURE_TRADES, {
        start: PM_NOW - 4 * 3600,
        seed: 0.5,
        now: { at: PM_NOW, yes: yesPrice(market, PM_NOW) },
      });
  const betting = {
    now: PM_NOW,
    wallet: true,
    balance: outside ? 100_000_000n : view === "short" ? 3_200_000n : 48_200_000n,
    connect: () => {},
    getUsdc: () => {},
    onBet: async () => ({ placed: false as const, maybe: false }),
    onPlaced: close,
    funding,
    fundingReading: view === "reading",
  };
  const state =
    view === "closed"
      ? { kind: "closed" as const, market: { ...market, end: PM_NOW - 600, winner: 2 } }
      : { kind: "open" as const, market };
  return (
    <div className="page">
      <SiteHeader />
      <MarketView
        state={state}
        now={PM_NOW}
        others={outside ? WORLD_LIST_MARKETS : LIST_MARKETS}
        onSide={(side) => setSheet({ side, open: true })}
        history={history}
        panel={<MarketPanel market={market} side={panelSide} onSide={setPanelSide} {...betting} />}
        yours={
          view === "open" || view === "closed" ? (
            <FixtureYourBet only={market.market} closed={view === "closed"} />
          ) : undefined
        }
      />
      {sheet && (
        <BetSheet
          key={sheet.side}
          open={sheet.open}
          market={market}
          side={sheet.side}
          onClose={close}
          {...betting}
        />
      )}
    </div>
  );
}

export default function Page({ params }: { params: Promise<{ name: string }> }) {
  const { name } = use(params);
  if (process.env.NODE_ENV === "production") notFound();
  const router = useRouter();
  const rip = useRip();
  const search = useSearchParams();
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  useEffect(() => {
    if (!mounted || name !== "studio-catalogue") return;
    const fields = document.getElementById("studio-inputs");
    const heading = fields?.querySelector(".studio-packs")?.previousElementSibling;
    if (fields && heading)
      fields.scrollTop = heading.getBoundingClientRect().top - fields.getBoundingClientRect().top;
  }, [mounted, name]);
  const [fixtureNow] = useState(() => Date.now());
  if (!mounted) return null;
  if (isSplitFixture(name)) return <SplitFixture name={name} />;
  if (isRibbonFixture(name)) return <RibbonFixture name={name} />;
  if (["your-pages", "your-pages-one", "your-pages-empty", "your-pages-declined"].includes(name))
    return (
      <PagesFixture
        declined={name === "your-pages-declined"}
        one={name === "your-pages-one"}
        empty={name === "your-pages-empty"}
      />
    );
  if (name.startsWith("creator-")) return <EntryFixture name={name} />;
  if (["studio-phone", "studio-laptop", "studio-sheet", "studio-catalogue"].includes(name))
    return (
      <Connected listed>
        <main className="page token-studio">
          <SiteHeader />
          <Editor
            initial={name === "studio-phone" ? undefined : studioDesign}
            fixture
            mint="DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263"
            metadata={{ name: "Bonk", symbol: "BONK", image: "/dev/token-logos/round.png" }}
            approved
            packs={
              name === "studio-catalogue"
                ? HOME_PACKS
                : [
                    {
                      ...pack,
                      code: "pokemon_25",
                      price: 25,
                      category: categoryOf("pokemon_25"),
                      name: "Pokémon Meadow",
                    },
                    pack,
                  ]
            }
            sheet={name === "studio-sheet" || name === "studio-catalogue"}
            device={name === "studio-laptop" ? "Laptop" : "Phone"}
          />
        </main>
      </Connected>
    );
  if (name === "pouches") {
    return (
      <main style={{ display: "flex", flexDirection: "column", gap: 24, padding: 16 }}>
        {SCENE_CATEGORIES.map((id) => [...CATEGORIES, MIXED].find((c) => c.id === id) ?? MIXED).map(
          (category) => (
            <div
              key={category.id}
              style={{ display: "flex", flexWrap: "wrap", justifyContent: "center", gap: 16 }}
            >
              {POUCH_PRICES.map((price) => (
                <div
                  key={price}
                  style={{
                    width: 112,
                    padding: "16px 8px",
                    background: `radial-gradient(closest-side, ${accentFor(price)}66, transparent)`,
                  }}
                >
                  <PackArt
                    pack={{
                      ...pack,
                      code: `${category.id}_${price}`,
                      name: packName({ code: `${category.id}_${price}`, category, price }),
                      category,
                      price,
                    }}
                    accent={accentFor(price)}
                  />
                </div>
              ))}
            </div>
          ),
        )}
      </main>
    );
  }
  const tokenPayState = name.startsWith("token-pay-")
    ? TOKEN_PAY[name.slice("token-pay-".length)]
    : undefined;
  if (name === "pack-page-other-token" || tokenPayState) {
    const state = tokenPayState;
    const pokemon = {
      ...pack,
      code: "dev_fixture_pack",
      name: packName({ code: "pokemon_25", category: categoryOf("pokemon_25"), price: 25 }),
      category: categoryOf("pokemon_25"),
      price: 25,
    };
    return (
      <>
        {state ? (
          <TokenPaySheet
            open
            state={state}
            onPick={() => {}}
            onBack={() => {}}
            onSwap={() => {}}
            onRetry={() => {}}
            onClose={() => {}}
          />
        ) : null}
        <PackDetailScreen
          pack={pokemon}
          loading={false}
          rip={{
            label: "Rip · $25",
            disabled: false,
            footnote: <AnyTokenLine held={12_800_000n} />,
            onRip: () => {},
          }}
        />
      </>
    );
  }
  if (PACK_OR_PUMP_FIXTURES.includes(name)) return <PackOrPumpFixture name={name} />;
  if (CARD_CHECKOUT_FIXTURES.includes(name))
    return <CardCheckoutFixture name={name} reveal={otter} Wrap={InspectionFixture} />;
  if (name === "pack-page" || name === "pack-page-error" || name === "pack-page-offer") {
    const pokemon = {
      ...pack,
      code: "dev_fixture_pack",
      name: packName({ code: "pokemon_250", category: categoryOf("pokemon_250"), price: 250 }),
      category: categoryOf("pokemon_250"),
      price: 250,
      mix: search.has("mix")
        ? [
            { id: "onepiece", label: "One Piece", share: 1 / 30 },
            { id: "riftbound", label: "Riftbound", share: 1 / 74 },
          ]
        : undefined,
    };
    return (
      <PackDetailScreen
        pack={pokemon}
        loading={false}
        rip={{
          label: "Need $200 more",
          disabled: true,
          hint: <p className="muted pack-hint">This pack costs $250. Your balance is $50.</p>,
          onRip: () => {},
        }}
        error={
          name === "pack-page-error"
            ? LONGEST_PACK_PAGE_ERROR
            : name === "pack-page-offer"
              ? refusalMessage("empty", pokemon.name)
              : undefined
        }
        offer={
          name === "pack-page-offer"
            ? {
                pack: {
                  ...pokemon,
                  price: 100,
                  name: packName({ code: "pokemon_100", category: pokemon.category, price: 100 }),
                },
                onTake: () => {},
              }
            : undefined
        }
      />
    );
  }

  if (name === "owned" && search.has("open")) {
    return (
      <Button
        variant="primary"
        onClick={() => {
          const opening = rip.begin(pack, { stage: "opening" });
          opening.deliver(otter, () => router.push("/dev/screens/owned?ripped"));
        }}
      >
        Open fixture
      </Button>
    );
  }

  if (name === "owned") {
    return (
      <InspectionFixture>
        <OwnedScreen
          reveal={otter}
          receipt={{ signature: DEV_SIGNATURE, network: "devnet" }}
          pack={pack}
          canAct
          onSell={() => {}}
          lending={{ borrow: true, ripAgain: true }}
          onBorrow={() => {}}
          onKeep={() => router.push("/cards")}
          justRipped={search.has("ripped")}
        />
      </InspectionFixture>
    );
  }
  if (name === "owned-rarity") {
    return (
      <InspectionFixture {...recordedHigher}>
        <OwnedScreen
          reveal={recordedHigher.reveal}
          pack={pack}
          canAct
          onSell={() => {}}
          lending={{ borrow: true, ripAgain: true }}
          onBorrow={() => {}}
        />
      </InspectionFixture>
    );
  }
  if (name === "held") {
    return <HeldCard reveal={otter} busy={false} onBorrow={() => {}} onTakeBack={() => {}} />;
  }
  if (name === "ticket-minimum") {
    return (
      <TradeTicket
        reveal={{ ...reveal, buyback: 24_000_000n }}
        limits={SPEC_LIMITS}
        busy={false}
        error={undefined}
        onBorrow={() => {}}
        onBack={() => {}}
      />
    );
  }
  if (name === "ticket-small" || name === "predict-small") {
    const smallReveal: Reveal = { ...reveal, buyback: 10_840_000n };
    return (
      <TradeTicket
        reveal={smallReveal}
        limits={SPEC_LIMITS}
        busy={false}
        error={undefined}
        onBorrow={() => {}}
        onBack={() => {}}
        {...(name === "predict-small"
          ? {
              preview: {
                tab: "predictions" as const,
                now: BigInt(Math.floor(Date.now() / 1000)),
                feed: "ready" as const,
                choices: devChoices(BigInt(Math.floor(Date.now() / 1000))),
              },
            }
          : {})}
      />
    );
  }
  if (name === "pm-ticket") return <PmTicketFixture />;
  if (name === "rip-full") return <RipTicketFixture buyback={38_000_000n} walletUsdc={40_000_000n} />;
  if (name === "rip-part") return <RipTicketFixture buyback={16_670_000n} walletUsdc={40_000_000n} />;
  if (name === "rip-none") return <RipTicketFixture buyback={9_000_000n} walletUsdc={5_000_000n} />;
  if (name === "pm-markets") return <PmTicketFixture list />;
  if (name === "pm-gap") return <PmTicketFixture list gap />;
  if (name === "direct-bets") return <PredictionsFixture opened="markets" />;
  if (name === "direct-bets-no-wallet") return <PredictionsFixture opened="markets" positions="no-wallet" />;
  if (name === "direct-bets-loading")
    return <PredictionsFixture opened="markets" markets="loading" positions="loading" />;
  if (name === "direct-bets-none")
    return <PredictionsFixture opened="markets" markets="none" positions="none" />;
  if (name === "market") return <MarketFixture view="open" />;
  if (name === "market-closed") return <MarketFixture view="closed" />;
  if (name === "market-sheet") return <MarketFixture view="sheet" />;
  if (name === "market-sheet-short") return <MarketFixture view="short" />;
  if (name === "direct-bets-world") return <PredictionsFixture opened="markets" markets="world" />;
  if (name === "market-world") return <MarketFixture view="world" />;
  if (name === "market-world-sheet") return <MarketFixture view="world-sheet" />;
  if (name === "positions-world") return <PredictionsFixture opened="positions" positions="world" />;
  if (name === "market-sheet-card") return <MarketFixture view="card" />;
  if (name === "market-sheet-wallet") return <MarketFixture view="wallet" />;
  if (name === "market-sheet-reading") return <MarketFixture view="reading" />;
  if (name === "bet-position")
    return (
      <BetPositionView
        pm={{
          market: "fixture-250k",
          title: buildTitle({ kind: "volume", day: "2026-11-27", threshold: 250000 }),
          side: "yes",
          owner: "Me11111111111111111111111111111111111111111",
          signature: "5".repeat(87),
        }}
        loanRef={{ card: reveal.card.address, loanNumber: 2n }}
        card={reveal.card.address}
        loanOpen
        given={{
          read: {
            title: buildTitle({ kind: "volume", day: "2026-11-27", threshold: 250000 }),
            amount: 31_776_732,
            worth: 29_870_000,
            winner: 0,
            end: PM_NOW + 5 * 3600,
          },
          claimed: () => {},
        }}
      />
    );
  if (name === "positions") return <PredictionsFixture opened="positions" />;
  if (name === "positions-none") return <PredictionsFixture opened="positions" positions="none" />;
  if (name === "positions-loading") return <PredictionsFixture opened="positions" positions="loading" />;
  if (name === "positions-no-wallet") return <PredictionsFixture opened="positions" positions="no-wallet" />;
  if (name === "yours-no-wallet") {
    return (
      <div className="page">
        <SiteHeader />
        <main className="cards-screen">
          <h1 className="terms-title">Your Cards</h1>
          <NoCards connect={() => {}} />
        </main>
      </div>
    );
  }
  if (name === "ticket") {
    return (
      <TradeTicket
        reveal={reveal}
        limits={SPEC_LIMITS}
        busy={false}
        error={undefined}
        onBorrow={() => {}}
        onBack={() => {}}
      />
    );
  }
  if (name.startsWith("predict-")) {
    const nowSec = BigInt(Math.floor(Date.now() / 1000));
    const choices = devChoices(nowSec);
    const view = name.slice("predict-".length);
    const common = {
      reveal,
      limits: SPEC_LIMITS,
      busy: false,
      error: undefined,
      onBorrow: () => {},
      onBack: () => {},
    };
    const base = { tab: "predictions" as const, now: nowSec };
    const previews: Record<string, NonNullable<React.ComponentProps<typeof TradeTicket>["preview"]>> = {
      list: { ...base, feed: "ready", choices },
      event: { ...base, feed: "ready", choices, eventId: "g1", outcomeKey: "g1-a:yes" },
      strikes: { ...base, feed: "ready", choices, eventId: "c1", outcomeKey: "c1-$100k:yes" },
      up: { ...base, feed: "ready", choices: [devUpDown(nowSec)], eventId: "u1", outcomeKey: "u1-up:yes" },
      down: {
        ...base,
        feed: "ready",
        choices: [devUpDown(nowSec)],
        eventId: "u1",
        outcomeKey: "u1-down:yes",
      },
      loading: { ...base, feed: "loading", choices: [] },
      none: { ...base, feed: "ready", choices: [] },
      error: { ...base, feed: "error", choices: [] },
      quote: {
        ...base,
        feed: "ready",
        choices,
        eventId: "g1",
        outcomeKey: "g1-a:yes",
        mainnet: true,
        quote: { contractsMicro: 18_240_000n, payoutUsd: 18_240_000n, feeUsd: 310_000n, costUsd: 9_960_000n },
      },
      noquote: {
        ...base,
        feed: "ready",
        choices,
        eventId: "g1",
        outcomeKey: "g1-a:yes",
        mainnet: true,
        quote: "none",
      },
    };
    if (view === "moved") {
      return (
        <>
          <TradeTicket {...common} preview={previews.event} />
          <BetConfirm
            confirm={{
              figures: {
                amount: 10_000_000n,
                label: "Down",
                priceUsd: 580_000n,
                contractsMicro: 16_780_000n,
                payoutUsd: 16_780_000n,
                feeUsd: 260_000n,
                costUsd: 9_740_000n,
                accepted: {
                  priceUsd: 460_000n,
                  contractsMicro: 21_160_000n,
                  payoutUsd: 21_160_000n,
                  feeUsd: 260_000n,
                  minPayoutUsd: 20_520_000n,
                },
                stage: "before-loan",
              },
              answer: () => {},
            }}
          />
        </>
      );
    }
    const preview = previews[view];
    if (preview) return <TradeTicket {...common} preview={preview} />;
  }
  if (name === "share") {
    const q = new URLSearchParams(window.location.search);
    const trade = {
      simulated: true as const,
      card: reveal.card.address,
      loanNumber: 1n,
      market: "SOL" as const,
      side: q.has("loss") ? ("short" as const) : ("long" as const),
      leverage: 3,
      collateral: 20_000_000n,
      status: "closed" as const,
      requestedAt: 0,
      entryPrice: 71_370_000n,
      exitPrice: 73_750_000n,
    };
    const venue = q.has("none")
      ? undefined
      : q.has("bet")
        ? venueOf({
            bet: devBet,
            read: {
              state: { kind: "won", payoutMicro: 10_830_000n, claim: "claimed" },
              canClaim: false,
              announcedContractsMicro: 10_830_000n,
              figures: {
                entryPriceUsd: 460_000n,
                markPriceUsd: null,
                valueUsd: null,
                pnlUsd: 5_720_000n,
                paysIfRightUsd: 10_830_000n,
              },
            },
            devnet: true,
          })
        : venueOf({ trade, devnet: true });
    return (
      <div className="page">
        <SiteHeader />
        <main className="screen">
          <div className="actions">
            <ShareCardButton
              card={reveal.card.address}
              imageUrl={reveal.card.imageUrl}
              facts={closedFacts({
                cardName: reveal.card.name,
                principal: 20_000_000n,
                end: { kind: "repaid", repaid: 20_200_000n },
                venue,
                devnet: true,
              })}
            />
          </div>
        </main>
      </div>
    );
  }
  if (name === "sold") {
    const direct = new URLSearchParams(window.location.search).has("direct");
    if (new URLSearchParams(window.location.search).has("loading")) {
      return (
        <div className="page">
          <SiteHeader />
          <SoldSkeleton lines={direct ? 1 : 3} />
        </div>
      );
    }
    return (
      <div className="page">
        <SiteHeader />
        <SoldView
          card={reveal.card.address}
          name={direct ? "2026 #014 Glimmer Otter" : reveal.card.name}
          imageUrl={reveal.card.imageUrl}
          price={direct ? undefined : 21_250_000n}
          received={direct ? 41_650_000n : 5_160_000n}
          receipt={{ signature: DEV_SIGNATURE, network: "devnet" }}
        >
          {direct ? null : <CardData card={reveal.card.address} />}
        </SoldView>
      </div>
    );
  }
  if (name === "sale-confirm") {
    const quoting = new URLSearchParams(window.location.search).has("quoting");
    return (
      <div className="page">
        <SiteHeader />
        <SaleConfirm
          ask={
            quoting
              ? { phase: "quoting" }
              : {
                  phase: "ready",
                  offer: saleOffer({ principal: 13_680_000n, fee: 136_800n }, {
                    price: "73000000",
                    expiresAt: Math.floor(Date.now() / 1000) + 600,
                  } as CustodyQuote),
                }
          }
          selling={false}
          onConfirm={() => {}}
          onBack={() => {}}
        />
      </div>
    );
  }
  const runName = /^wait-(sell|repay|giveup|collect|close)-(running|paying|done|failed)$/.exec(name);
  if (runName) {
    const run = runName[1] as RunKind;
    const at = runName[2];
    const last = RUN_STEP_WORDS[run].length - 1;
    const events: RunEvent[] =
      at === "running"
        ? []
        : at === "paying"
          ? [{ type: "progress", step: last, approving: false }]
          : at === "done"
            ? [{ type: "progress", step: last, approving: false }, { type: "done" }]
            : [{ type: "failed", message: "You declined in your wallet." }];
    return (
      <CardWait
        state={events.reduce(runReduce, startRun(run))}
        amount={run === "repay" ? "$10.10" : run === "close" ? "$34.12" : "$9.90"}
        walletName="Phantom"
        card={{ address: reveal.card.address, imageUrl: reveal.card.imageUrl, name: reveal.card.name }}
        actions={
          at === "done"
            ? [{ label: "See your receipt", onClick: () => {} }]
            : at === "failed"
              ? [
                  { label: "Try again", onClick: () => {} },
                  { label: "Back", onClick: () => {}, link: true },
                ]
              : []
        }
      />
    );
  }
  if (name.startsWith("wait-")) {
    const [, at, kindWord] = name.split("-");
    const about: About = {
      choice:
        kindWord === "bet"
          ? {
              kind: "predict",
              principal: 15_610_000n,
              minDeadline: 0n,
              title: "SOL up or down",
              pick: {
                option: { label: "Up" },
                outcomeLabel: "Up",
                side: "yes",
                amount: 15_610_000n,
              } as never,
            }
          : {
              kind: "perps",
              principal: 15_610_000n,
              minDeadline: 0n,
              market: "SOL",
              side: "long",
              leverage: 3,
            },
      owed: 15_760_000n,
    };
    const result =
      kindWord === "bet"
        ? { bet: { kind: "order", label: "Up", contractsMicro: 24_140_000n } as StoredBet }
        : {
            trade: {
              entryPrice: 71_210_000n,
              simulated: false,
              phoenix: { liquidation: "47470000" },
            } as unknown as SimulatedTrade,
          };
    const states: Record<string, WaitingState> = {
      fresh: { at: "running", about, step: "secure", wallet: false, freshPriceAt: fixtureNow + 42_000 },
      spent: {
        at: "stopped",
        about,
        step: "borrow",
        borrowed: false,
        held: true,
        why: "price-spent",
        message: "The vault's price offer ran out. Press Continue to get a fresh one.",
        again: true,
        freshPriceAt: fixtureNow + 42_000,
      },
      secure: { at: "running", about, step: "secure", wallet: true },
      borrow: { at: "running", about, step: "borrow", wallet: false },
      place: { at: "running", about, step: "place", wallet: true },
      done: { at: "done", about, result },
      failed: {
        at: "stopped",
        about,
        step: "secure",
        borrowed: false,
        held: false,
        why: "failed",
        message: "You declined in your wallet.",
        again: false,
      },
      held: {
        at: "stopped",
        about,
        step: "borrow",
        borrowed: false,
        held: true,
        why: "refused",
        message: PLAIN["attestor-unreachable"] ?? "",
        again: true,
      },
      moved: {
        at: "stopped",
        about,
        step: "borrow",
        borrowed: false,
        held: true,
        why: "bet-moved",
        message: BET_MOVED,
        again: false,
      },
      lost: {
        at: "stopped",
        about,
        step: "place",
        borrowed: true,
        held: false,
        why: "failed",
        message: "",
        again: false,
      },
    };
    const view = borrowWords(states[at] ?? states.failed, { walletName: "Phantom", now: fixtureNow });
    return (
      <ScreenUnderWait
        wait={
          <CardWait
            borrow={view}
            card={{ address: reveal.card.address, imageUrl: reveal.card.imageUrl, name: reveal.card.name }}
            actions={view.buttons.map(({ move: _, ...button }) => ({ ...button, onClick: () => {} }))}
          />
        }
      >
        {kindWord === "bet" ? (
          <PmTicketFixture busy />
        ) : (
          <TradeTicket
            reveal={reveal}
            limits={SPEC_LIMITS}
            busy
            error={undefined}
            onBorrow={() => {}}
            onBack={() => {}}
          />
        )}
      </ScreenUnderWait>
    );
  }
  if (name === "rarity") {
    return (
      <div className="rarity-preview">
        {TIER_KEYS.map((tier) => (
          <div key={tier} className={`rip3d-detail fx-${TIERS[tier].effect}`} style={tierStyle(tier)}>
            <span className="rip3d-detail-label">Rarity</span>
            <strong className="rip3d-detail-value">
              {TIERS[tier].name}
              <RarityEffect effect={TIERS[tier].effect} text={TIERS[tier].name} />
            </strong>
          </div>
        ))}
      </div>
    );
  }
  if (name === "sweep") {
    return (
      <main className="screen sweep-preview">
        <Button variant="primary" className="rip" sweep>
          Rip · $25
        </Button>
        <Button variant="primary" className="rip" sweep disabled>
          Rip · $25
        </Button>
        <Button variant="primary" className="rip" sweep pending>
          Rip · $25
        </Button>
        <p className="sweep-preview-chance">
          <SweepText>50%</SweepText>
        </p>
      </main>
    );
  }
  if (name === "busy-buttons") {
    // Ticket 255, design A1: each button at rest, then busy; the last row is disabled, to tell it from busy.
    const pair = (rest: ReactNode, busy: ReactNode) => (
      <div className="busy-preview-pair">
        {rest}
        {busy}
      </div>
    );
    return (
      <main className="screen busy-preview">
        {pair(
          <Button variant="primary" className="rip">
            Rip · $25
          </Button>,
          <Button variant="primary" className="rip" pending pendingLabel="Opening your Pack">
            Rip · $25
          </Button>,
        )}
        {pair(
          <Button variant="primary" detail="about $25.11">
            Sell for 9,078 TWO
          </Button>,
          <Button variant="primary" detail="about $25.11" pending pendingLabel="Selling your Card">
            Sell for 9,078 TWO
          </Button>,
        )}
        {pair(
          <Button variant="quiet">Keep</Button>,
          <Button variant="quiet" disabled>
            Keep
          </Button>,
        )}
        {pair(
          <Button>Edit</Button>,
          <Button pending pendingLabel="Saving">
            Edit
          </Button>,
        )}
        {pair(
          <Button variant="primary" size="small">
            Publish
          </Button>,
          <Button variant="primary" size="small" pending pendingLabel="Publishing">
            Publish
          </Button>,
        )}
        {pair(
          <Button variant="destructive">Sell Card to repay</Button>,
          <Button variant="destructive" pending pendingLabel="Selling your Card">
            Sell Card to repay
          </Button>,
        )}
        {pair(
          <Button variant="primary" disabled>
            Rip · $25
          </Button>,
          <Button disabled>Edit</Button>,
        )}
      </main>
    );
  }
  if (name === "packs-share") return <PacksWithShare />;
  const home = HOME_SCREENS[name];
  if (home) return <HomeFixtureScreen {...home} />;
  if (name === "skeletons") {
    return (
      <div className="page">
        <SiteHeader />
        <main className="cards-screen">
          <PacksSkeleton />
          <ChartSkeleton />
          <GridSkeleton />
          <YoursSkeleton />
          <CardScreenSkeleton label="Opening your Card" />
        </main>
      </div>
    );
  }
  if (name === "yours-pending" || name === "yours-pack-not-covered" || name === "yours-pack-not-opened") {
    // Made 12:00 UTC, the screen read at 12:11 or 14:20 UTC: tried until 14:00, refund by about 15:10.
    const made = Date.UTC(2026, 11, 16, 12, 0);
    const times = { tryUntil: made + OPEN_WINDOW_MS, refundBy: made + REFUND_BY_MS };
    const stuck =
      name === "yours-pack-not-covered"
        ? { createdAt: made, stuck: { kind: "not-covered" as const, ...times } }
        : name === "yours-pack-not-opened"
          ? { createdAt: made, overdue: true, stuck: { kind: "not-opened" as const, ...times } }
          : {};
    const at =
      name === "yours-pack-not-opened"
        ? made + 140 * 60_000
        : name === "yours-pending"
          ? 700_000
          : made + 11 * 60_000;
    return (
      <YoursFixture
        rows={[{ ...owned, windowEndsAt: undefined, unpriced: true, value: 0n }]}
        now={700n}
        banners={
          <PendingPacks
            shown={new Set()}
            now={at}
            purchases={[
              {
                id: "pending",
                revision: 1,
                network: "devnet",
                wallet: "Ana",
                packType: null,
                createdAt: 0,
                updatedAt: 0,
                payment: "paid",
                signature: DEV_SIGNATURE,
                chain: { seen: "confirmed", error: false },
                locksWallet: false,
                overdue: false,
                ...stuck,
              },
            ]}
          />
        }
      />
    );
  }
  if (name === "yours-load") {
    return <YoursLoad wallet={FIXTURE_WALLET} late={Number(search.get("late") ?? 600)} />;
  }
  if (name === "yours-token-one") {
    return <YoursFixture rows={[HERON]} origins={new Map([[HERON.card, PUNCH]])} />;
  }
  if (name === "yours-token-twelve") {
    return (
      <YoursFixture
        rows={TWELVE.map((c) => c.row)}
        origins={new Map(TWELVE.map((c) => [c.row.card, c.token]))}
        sold={[SOLD_FOX]}
        banners={<CheckoutBanner state="revealed" card={TWELVE[4]?.row} />}
      />
    );
  }
  if (name === "yours-token-opening") {
    return (
      <YoursFixture
        rows={[HERON]}
        origins={new Map([[HERON.card, PUNCH]])}
        banners={<CheckoutBanner state="paid" />}
      />
    );
  }
  if (name === "yours-token-none" || name === "owned-empty" || name === "owned-empty-sold") {
    // Ana holds no Card: never bought, or three sold.
    const sold =
      name === "owned-empty-sold"
        ? [
            SOLD_FOX,
            // The longest words a row holds: a full graded title, and a sale that names its price and its payout.
            {
              ...SOLD_FOX,
              card: `SoldWhale${"1".repeat(34)}`,
              name: "1999 #131 Dark Blastoise Holo 1st Edition Team Rocket PSA 9",
              imageUrl: "/slab-whale.webp",
              price: "1248360000",
              refund: "1186940000",
              at: 1,
            },
            { ...SOLD_FOX, card: `SoldHeron${"1".repeat(34)}`, name: "Moss Heron PSA 8", at: 2 },
          ]
        : [];
    return (
      <div className="page">
        <SiteHeader />
        <main className="cards-screen">
          <div className="cards-head">
            <h1 className="screen-title">Your Cards</h1>
            <SoldHistoryChip sold={sold} />
          </div>
          <EmptyCards invite={emptyCardsInvite({ heldBefore: sold.length, origins: [], tokens: {} })} />
        </main>
      </div>
    );
  }
  if (name === "yours-run") {
    // Ana's Otter is on loan; its Loan ripped the Heron, which carries no Loan. A fixed Deadline keeps the screenshot still.
    const deadline = BigInt(Date.parse("2026-12-17T12:00:00Z") / 1000);
    return (
      <YoursFixture
        rows={[
          {
            ...owned,
            card: "RunOtter11111111111111111111111111111111111",
            imageUrl: "/slab-glimmer-otter.webp",
            windowEndsAt: undefined,
            status: "On loan",
            owed: 25_250_000n,
            deadline,
          },
          {
            ...owned,
            card: "RunHeron11111111111111111111111111111111111",
            name: "Moss Heron PSA 9",
            grade: "PSA 9",
            value: 31_000_000n,
            imageUrl: "/slab-glimmer-otter.webp",
            windowEndsAt: undefined,
          },
          {
            ...owned,
            card: "OwnedOther111111111111111111111111111111111",
            name: "Tide Beetle CGC 8",
            grade: "CGC 8",
            value: 12_000_000n,
            imageUrl: "/slab-glimmer-otter.webp",
            windowEndsAt: undefined,
          },
        ]}
        runs={[
          {
            cards: [
              "RunOtter11111111111111111111111111111111111",
              "RunHeron11111111111111111111111111111111111",
            ],
          },
        ]}
        now={deadline - 3n * 86_400n}
      />
    );
  }
  if (name === "yours-long" || name === "yours" || name === "yours-reload") {
    const now = new Date();
    const list = (
      <>
        <YoursCollection
          origins={new Map([["Whale11111111111111111111111111111111111111", PUNCH]])}
          tokens={TOKENS}
          rows={[
            { ...longRow, imageUrl: "/slab-heron.webp" },
            { ...shortRow, imageUrl: "/slab-beetle.webp" },
            {
              ...betRow,
              name: "Glimmer Otter PSA 10",
              imageUrl: "/slab-glimmer-otter.webp",
              deadline: BigInt(Math.floor(now.getTime() / 1000)) + 3600n,
            },
            {
              ...owned,
              card: "Whale11111111111111111111111111111111111111",
              name: "Tidal Whale PSA 10",
              imageUrl: "/slab-whale.webp",
              borrowable: true,
              windowEndsAt: new Date(now.getTime() + 86400000),
            },
            {
              kind: "loose-bet",
              reading: false,
              card: "LooseBetCard1111111111111111111111111111111",
              loanNumber: 9n,
              name: "2023 #080 Slowbro PSA 10 Japanese Sv2a- 151 Pokemon",
              imageUrl: "/slab-glimmer-otter.webp",
              value: 0n,
              question: "Jacksonville State Gamecocks vs. UC Davis Aggies",
              outcome: { label: "UC Davis Aggies", tone: "neutral" },
              pnl: -350_000n,
              status: "Open",
              over: false,
            },
            ...ownedInEveryState(now).map((row) => ({
              ...row,
              borrowable: true,
              imageUrl: row.imageUrl ?? "/slab-glimmer-otter.webp",
            })),
            ...(name === "yours-long"
              ? Array.from({ length: 100 }, (_, i) => ({
                  ...owned,
                  card: `Kept${i}`,
                  name: `Glimmer Otter #${i}`,
                  value: BigInt(i + 1) * 1_000_000n,
                  imageUrl: i % 5 ? "/slab-glimmer-otter.webp" : undefined,
                  windowEndsAt: undefined,
                }))
              : []),
          ]}
          now={BigInt(Math.floor(now.getTime() / 1000))}
          sold={[
            {
              card: "SOLDCARD",
              name: "2023 #181 Dragonair PSA 10 Mew EN-151",
              imageUrl: "/slab-glimmer-otter.webp",
              refund: "20700000",
              price: "51000000",
              at: 0,
              signature: DEV_SIGNATURE,
            },
          ]}
        />
      </>
    );
    if (name === "yours-reload") return <YoursReload>{list}</YoursReload>;
    return (
      <div className="page">
        <SiteHeader />
        <main className="cards-screen">
          <h1 className="terms-title">Your Cards</h1>
          {list}
        </main>
      </div>
    );
  }
  notFound();
}

const HOME_PACK = "onepiece_50";
const HOME_PACKS = homePacks.packs as Pack[];
const PACK_PAGE_CONTENTS: HomeFixture["contents"] = {
  dev_fixture_pack: {
    cards: { items: [] },
    pulls: { items: homeOnePiece.pulls.items.slice(0, 3) },
    splitPrices: {
      questions: [
        {
          id: "grade",
          title: "What grade?",
          answers: [
            { label: "PSA 10", price: "150000000", odds: 60 },
            { label: "PSA 9", price: "75000000", odds: 30 },
            { label: "Other", price: "25000000", odds: 10 },
          ],
        },
      ],
    },
  },
};
const HOME_CONTENTS = { [HOME_PACK]: homeOnePiece } as HomeFixture["contents"];

const FIXTURE_WALLET: AppWallet = {
  name: DEMO_WALLET_NAME,
  address: address("FEyMaoeTEPFw9ouWDqXzQs5BqRzmmJdXRsGpbaqsFTLB"),
  signTransaction: () => Promise.reject(new Error("The fixture wallet signs nothing.")),
};

const HOME_SCREENS: Record<string, { markets: FixtureMarkets; wallet?: true }> = {
  home: { markets: { state: "loaded", list: HOME_MARKETS } },
  "home-markets-loading": { markets: { state: "loading" } },
  "home-markets-none": { markets: { state: "none" } },
  "home-markets-error": { markets: { state: "error" } },
  "home-wallet": { markets: { state: "loaded", list: HOME_MARKETS }, wallet: true },
  "home-mainnet": { markets: { state: "loaded", list: HOME_MARKETS } },
};

function HomeFixtureScreen({ markets, wallet }: { markets: FixtureMarkets; wallet?: true }) {
  const { chooseWallet } = useWallet();
  const [ready, setReady] = useState(false);
  useEffect(() => {
    const fixture: HomeFixture = { packs: HOME_PACKS, contents: HOME_CONTENTS, markets };
    rememberPack(HOME_PACK);
    const stop = answerFetch((url, body) => homeFixtureAnswer(url, fixture, body));
    if (wallet) chooseWallet(FIXTURE_WALLET);
    setReady(true);
    return () => {
      if (wallet) chooseWallet(undefined);
      stop();
    };
  }, [markets, wallet, chooseWallet]);
  return ready ? <App initialPacks={HOME_PACKS} initialPackCode={HOME_PACK} /> : null;
}

function PacksWithShare() {
  const { packs } = usePackList();
  const [index, setIndex] = useState(1);
  return (
    <PackScreen
      packs={packs}
      total={packs?.length ?? 0}
      chips={chipsFor(packs ?? [])}
      chip="all"
      onChip={() => {}}
      packsError={false}
      onRetryPacks={() => {}}
      index={index}
      onIndex={setIndex}
      onOpen={() => {}}
      collect={<ShareNotice amount={3_730_000n} />}
      rip={{ label: "Rip", disabled: false, onRip: () => {} }}
      leaving={false}
    />
  );
}

function YoursReload({ children }: { children: ReactNode }) {
  const [shown, setShown] = useState(false);
  const [sized, setSized] = useState(true);
  const main = useRef<HTMLElement>(null);
  useEffect(() => {
    setSized(new URLSearchParams(window.location.search).get("sizes") !== "0");
    const t = setTimeout(() => setShown(true), 1500);
    return () => clearTimeout(t);
  }, []);
  useEffect(() => {
    if (!shown || !main.current) return;
    const counts = [...main.current.querySelectorAll(".yours-section > .yours-card")].map(
      (c) => c.children.length,
    );
    saveShape(browserStore(), DEV_LIST_WALLET, counts);
  }, [shown]);
  useListSizes(main, shown ? DEV_LIST_WALLET : undefined);
  return (
    <div className="page">
      <SiteHeader />
      <main className="cards-screen" ref={main}>
        <h1 className="terms-title">Your Cards</h1>
        {shown ? children : <SkeletonFromLastVisit wallet={DEV_LIST_WALLET} sized={sized} />}
      </main>
    </div>
  );
}

const DEV_LIST_WALLET = "dev-fixture-list";

function YoursFixture({
  rows,
  origins = new Map(),
  sold,
  banners,
  runs,
  now = TOKEN_NOW,
}: {
  rows: YoursRow[];
  origins?: ReadonlyMap<string, string>;
  sold?: SoldRecord[];
  banners?: ReactNode;
  runs?: Run[];
  now?: bigint;
}) {
  return (
    <div className="page">
      <SiteHeader />
      <main className="cards-screen">
        <h1 className="terms-title">Your Cards</h1>
        <YoursCollection
          rows={rows}
          origins={origins}
          tokens={TOKENS}
          now={now}
          sold={sold}
          banners={banners}
          runs={runs}
        />
      </main>
    </div>
  );
}

/** A token checkout's banner, in the words the live list uses for that state. */
function CheckoutBanner({ state, card }: { state: "paid" | "revealed"; card?: OwnedRow }) {
  const line = unfinishedCheckout({
    id: "fixture",
    kind: "public",
    state,
    destination: PUNCH,
    wallet: "Carla",
    source: "page",
    packs: ["pokemon_25"],
    pack: { code: "pokemon_25", price: "25000000", signature: DEV_SIGNATURE },
    ...(card ? { card: { address: card.card, name: card.name, imageUrl: card.imageUrl ?? null } } : {}),
  });
  return line ? <YoursBanner href={line.href}>{line.text}</YoursBanner> : null;
}
