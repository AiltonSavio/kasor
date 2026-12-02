// DEV ONLY: the owned Card, the trade ticket and Your Cards with fixed data and no wallet, for the layout check
// (scripts/check-layout.mjs) and design checks.
"use client";

const DEV_SIGNATURE =
  "5UJFX1VSSLjxeSSTcEZdnuRgDY8S9BJa6eLRbFZ6oaZ8mMvMbTPA7G6m7M3f1s8S66D4he39WQa8SSGsvibdcV72";

import { address } from "@solana/kit";
import { notFound, useRouter } from "next/navigation";
import { type ReactNode, use, useEffect, useRef, useState } from "react";
import { App } from "@/components/App";
import { BetConfirm } from "@/components/BetConfirm";
import { BetSheet } from "@/components/BetSheet";
import { Button } from "@/components/Button";
import { CardData } from "@/components/CardData";
import { NoCards } from "@/components/CardsScreen";
import { CardWait } from "@/components/CardWait";
import { MarketPanel } from "@/components/MarketPanel";
import { MarketView } from "@/components/MarketScreen";
import { OwnedScreen } from "@/components/OwnedScreen";
import { PackArt } from "@/components/PackArt";
import { PackDetailScreen } from "@/components/PackDetailScreen";
import { PackScreen } from "@/components/PackScreen";
import { PositionRow } from "@/components/PositionRow";
import { MarketFeed, MarketsSkeleton, PredictionsTitle } from "@/components/PredictionsBoard";
import { receiptTail } from "@/components/Receipt";
import { RarityEffect } from "@/components/rip3d/Rip3D";
import { SaleConfirm } from "@/components/SaleConfirm";
import { ShareCardButton } from "@/components/ShareCardButton";
import { ShareNotice } from "@/components/ShareNotice";
import { SiteHeader } from "@/components/SiteHeader";
import {
  CardScreenSkeleton,
  ChartSkeleton,
  GridSkeleton,
  PacksSkeleton,
  SoldSkeleton,
  YoursSkeleton,
} from "@/components/Skeletons";
import { SoldRow } from "@/components/SoldRow";
import { SoldView } from "@/components/SoldView";
import { SweepText } from "@/components/SweepText";
import { Tile } from "@/components/Tile";
import { AnyTokenLine, TokenPaySheet } from "@/components/TokenPaySheet";
import { type TradeSelection, TradeTicket } from "@/components/TradeTicket";
import { useWallet } from "@/components/WalletContext";
import { YoursList } from "@/components/YoursList";
import { SkeletonFromLastVisit, useListSizes } from "@/components/YoursSizes";
import { SPEC_LIMITS } from "@/lib/borrow";
import type { CustodyQuote } from "@/lib/cc";
import type { Reveal } from "@/lib/flow";
import { COLLECTOR_TROUBLE, refusalMessage } from "@/lib/flow";
import { browserStore } from "@/lib/history";
import { answerFetch, type FixtureMarkets, type HomeFixture, homeFixtureAnswer } from "@/lib/homeFixture";
import { rememberPack } from "@/lib/lastPack";
import { formatUsdc } from "@/lib/money";
import { SCENE_CATEGORIES } from "@/lib/packArt";
import { chipsFor } from "@/lib/packFilter";
import { accentFor, CATEGORIES, categoryOf, type Pack, packName, TIER_KEYS } from "@/lib/packs";
import { HOME_MARKETS, LIST_MARKETS, PM_NOW, pmMarket } from "@/lib/pm/fixtureMarkets";
import { historyOf, type Trade } from "@/lib/pm/history";
import { yesPrice } from "@/lib/pm/market";
import { buildTitle } from "@/lib/pm/rules";
import { POUCH_PRICES } from "@/lib/pouches";
import { devChoices, devUpDown } from "@/lib/predict/devData";
import type { StoredBet } from "@/lib/predict/store";
import { TIERS, tierStyle } from "@/lib/rarity";
import { CONNECTION_LOST, GENERIC_FAILURE, NETWORK_BUSY } from "@/lib/rpcRetry";
import { type RunEvent, type RunKind, runReduce, startRun } from "@/lib/runWait";
import { saleOffer } from "@/lib/sale";
import { closedFacts, venueOf } from "@/lib/shareCard";
import { RUN_STEP_WORDS } from "@/lib/stepWords";
import { startWait, type WaitEvent, waitReduce } from "@/lib/wait";
import { DEMO_WALLET_NAME } from "@/lib/wallet/demo";
import type { AppWallet } from "@/lib/wallet/types";
import type { OwnedRow } from "@/lib/yoursSections";
import { saveShape } from "@/lib/yoursShape";
import homeOnePiece from "../../../../../test/fixtures/home/onepiece_50.json";
import homePacks from "../../../../../test/fixtures/home/packs.json";
import { STATES as TOKEN_PAY } from "../../../../../test/fixtures/token-pay";
import { betRow, longRow, owned, shortRow } from "../../../../../test/fixtures/yours-rows";
import { SPLIT_FIXTURES, SplitFixture, type SplitFixtureName } from "./split-fixtures";

const reveal: Reveal = {
  packType: "onepiece_50",
  buyback: 51_000_000n,
  buybackEndsAt: new Date(Date.now() + 3 * 86_400_000),
  card: {
    address: "HUVJkViaA5Ak6QGW34GJ4utvawfhYf54vcYBBkNM8C9V",
    name: "2023 #080 Slowbro PSA 10 Japanese Sv2a-Pokemon Card 151",
    imageUrl: "/slab-glimmer-otter.webp",
    insuredValue: 60,
    rarity: "Common",
  },
};

/** The longest sentence the pack page can print above its button, so the layout is checked against the worst case. */
const LONGEST_PACK_PAGE_ERROR = [CONNECTION_LOST, NETWORK_BUSY, COLLECTOR_TROUBLE, GENERIC_FAILURE].reduce(
  (a, b) => (b.length > a.length ? b : a),
);

// The pack page fixtures stand on a pack code the pack list does not know. Its tabs read answers that are fixed here, so no request
// of the screen fails and the screenshots read nothing live: no cards and no pulls.
if (typeof window !== "undefined" && !(window as { __fixturePackFetch?: boolean }).__fixturePackFetch) {
  (window as { __fixturePackFetch?: boolean }).__fixturePackFetch = true;
  answerFetch((url) =>
    url.includes("/api/packs/dev_fixture_pack")
      ? { json: url.includes("?") ? { items: [] } : { cards: [], pulls: [] } }
      : undefined,
  );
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

/** One owned Card per countdown state, from the moment the screen opens: plenty, close, last day, closed. */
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
      grade: "PSA 9",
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

/** A sandbox bet for the receipts' fixtures. */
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

function PmTicketFixture({
  list,
  gap,
}: {
  /** Show the list of markets instead of the chosen one. */
  list?: boolean;
  /** A mainnet Loan whose Deadline leaves no room for any of the markets. */
  gap?: boolean;
}) {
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
      busy={false}
      error={undefined}
      onBorrow={() => {}}
      onBack={() => {}}
      pmFixture={{
        markets: gap ? PM_MARKETS.slice(0, 2) : PM_MARKETS,
        now: BigInt(PM_NOW),
        ...(gap ? { network: "mainnet" as const } : {}),
      }}
      selection={selection}
      onSelect={onSelect}
    />
  );
}

/** The fixtures' wallet bet: a winning Yes on yesterday's count, and an open No on today's. */
function FixturePositions({ only, closed }: { only?: string; closed?: boolean }) {
  const rows = [
    {
      market: "fixture-280",
      title: "More than 280 packs yesterday?",
      side: "yes" as const,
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
      title: "More than 300 packs today?",
      side: "no" as const,
      read: {
        title: "Packs bought on 2026-11-27 UTC: more than 300?",
        amount: 16_950_000,
        worth: 10_000_000,
        winner: closed ? 2 : 0,
        end: closed ? PM_NOW - 600 : PM_NOW + 12 * 3600,
      },
    },
  ].filter((r) => only === undefined || r.market === only);
  return (
    <section className="pos-section" aria-labelledby="pos-heading">
      <h2 id="pos-heading" className="predict-heading">
        {only ? "Your bet" : "Your positions"}
      </h2>
      <ul className="pos-list">
        {rows.map((r) => (
          <PositionRow
            key={r.market}
            title={r.title}
            side={r.side}
            now={PM_NOW}
            read={r.read}
            busy={false}
            canClaim
            onClaim={() => {}}
          />
        ))}
      </ul>
    </section>
  );
}

/** The Predictions list: the markets, with no wallet, while they are read, and with none open. */
function MarketListFixture({ view }: { view: "list" | "no-wallet" | "loading" | "none" }) {
  return (
    <div className="page">
      <SiteHeader />
      <main className="cards-screen predictions-screen">
        <PredictionsTitle balance={view === "list" || view === "none" ? 48_200_000n : undefined} />
        {view === "loading" ? (
          <MarketsSkeleton />
        ) : (
          <MarketFeed fixture={{ markets: view === "none" ? [] : LIST_MARKETS, now: PM_NOW }} />
        )}
        {view === "list" && <FixturePositions />}
      </main>
    </div>
  );
}

/**
 * A market's own screen (ticket 99): open with the wallet's bet on it, closed with its result, and its bet sheet, with
 * enough USDC and short of it.
 */
/** A fixture market's trades: Yes bought up from 50% to 81% over three hours by four wallets, with one No along the way. */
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

function MarketFixture({ view }: { view: "open" | "closed" | "sheet" | "short" }) {
  const [sheet, setSheet] = useState<{ side: "yes" | "no"; open: boolean } | undefined>(
    view === "sheet" || view === "short" ? { side: "yes", open: true } : undefined,
  );
  const [panelSide, setPanelSide] = useState<"yes" | "no">("yes");
  const close = () => setSheet((s) => s && { ...s, open: false });
  const market = LIST_MARKETS[1];
  if (!market) return null;
  const history = historyOf(FIXTURE_TRADES, {
    start: PM_NOW - 4 * 3600,
    seed: 0.5,
    now: { at: PM_NOW, yes: yesPrice(market, PM_NOW) },
  });
  const betting = {
    now: PM_NOW,
    wallet: true,
    balance: view === "short" ? 3_200_000n : 48_200_000n,
    connect: () => {},
    getUsdc: () => {},
    onBet: async () => ({ placed: false as const, maybe: false }),
    onPlaced: close,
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
        others={LIST_MARKETS}
        onSide={(side) => setSheet({ side, open: true })}
        history={history}
        panel={<MarketPanel market={market} side={panelSide} onSide={setPanelSide} {...betting} />}
        yours={
          view === "open" || view === "closed" ? (
            <FixturePositions only={market.market} closed={view === "closed"} />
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
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  // the moment the countdowns of wait-fresh and wait-spent start from
  const [fixtureNow] = useState(() => Date.now());
  if (!mounted) return null;
  if ((SPLIT_FIXTURES as readonly string[]).includes(name))
    return <SplitFixture name={name as SplitFixtureName} />;
  // Every pouch, cheapest first, with its lettering and its light (ticket 72): its own engraving (the first category with
  // no scene), then a scene printed in it (Pokémon).
  if (name === "pouches") {
    const bare = CATEGORIES.find((c) => !SCENE_CATEGORIES.includes(c.id))?.id;
    if (!bare)
      throw new Error("Every category has a scene: pick another way to show the pouches' own engraving");
    return (
      <main style={{ display: "flex", flexDirection: "column", gap: 24, padding: 16 }}>
        {[bare, "pokemon"].map((id) => (
          <div key={id} style={{ display: "flex", flexWrap: "wrap", justifyContent: "center", gap: 16 }}>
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
                    code: `${id}_${price}`,
                    name: packName({ code: `${id}_${price}`, category: categoryOf(`${id}_${price}`), price }),
                    category: categoryOf(`${id}_${price}`),
                    price,
                  }}
                  accent={accentFor(price)}
                />
              </div>
            ))}
          </div>
        ))}
      </main>
    );
  }
  // Ticket 112, mainnet: the pack page 12.20 USDC short offers another token, and the sheet over it in each of its states.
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
  // The pack page with a $0 wallet: "Need $200 more", then with a two-line error above the button, then with a refusal and its offer.
  if (name === "pack-page" || name === "pack-page-error" || name === "pack-page-offer") {
    // the code is one the pack list does not know, and its tabs read fixed answers (see the top of this file)
    const pokemon = {
      ...pack,
      code: "dev_fixture_pack",
      name: packName({ code: "pokemon_250", category: categoryOf("pokemon_250"), price: 250 }),
      category: categoryOf("pokemon_250"),
      price: 250,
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

  if (name === "owned") {
    return (
      <OwnedScreen
        reveal={reveal}
        receipt={{ signature: DEV_SIGNATURE, network: "devnet" }}
        pack={pack}
        canAct
        onSell={() => {}}
        onBorrow={() => {}}
        onKeep={() => router.push("/cards")}
        justRipped={new URLSearchParams(window.location.search).has("ripped")}
      />
    );
  }
  if (name === "ticket-minimum") {
    // A pull worth $26: bought back at $24, of which $18 can be borrowed. 25% and 50% are under the $10 smallest Loan,
    // so those two chips are disabled and say "Min $10" under their percentage.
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
    // A pull worth $12.75: bought back at $10.84, of which $8.13 can be borrowed. Too little for a perp, enough for a bet.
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
  if (name === "pm-markets") return <PmTicketFixture list />;
  if (name === "pm-gap") return <PmTicketFixture list gap />;
  if (name === "direct-bets") return <MarketListFixture view="list" />;
  // ticket 97: the two tabs a Player opens before connecting a wallet
  if (name === "direct-bets-no-wallet") return <MarketListFixture view="no-wallet" />;
  // ticket 98: the list while the markets are read, and with none open
  if (name === "direct-bets-loading") return <MarketListFixture view="loading" />;
  if (name === "direct-bets-none") return <MarketListFixture view="none" />;
  // ticket 99: a market's own screen and its bet sheet
  if (name === "market") return <MarketFixture view="open" />;
  if (name === "market-closed") return <MarketFixture view="closed" />;
  if (name === "market-sheet") return <MarketFixture view="sheet" />;
  if (name === "market-sheet-short") return <MarketFixture view="short" />;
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
    // Ticket 43's share sheet on a repaid Loan: a $20 SOL Long 3x from 71.37 to 73.75. `?loss` makes it a Short, `?bet` a won
    // bet, `?none` a Loan with nothing remembered of its trade.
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
    // A Card sold after its Loan: 85% of $25 insured, of which the Loan and its 1% fee took $16.09. `?loading` shows its skeleton.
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
          tail={
            new URLSearchParams(window.location.search).has("bet")
              ? receiptTail({
                  bet: devBet,
                  devnet: true,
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
                })
              : undefined
          }
        >
          {direct ? null : <CardData card={reveal.card.address} />}
        </SoldView>
      </div>
    );
  }
  if (name === "sale-confirm") {
    // The question before a Card is given up, with the Seeker run's Slowbro: $73, a 13.8168 USDC debt, 59.1832 USDC left.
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
                    expiresAt: 0,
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
    // The wait of Sell, Repay, Give up, Collect and Close trade: wait-<sell|repay|giveup|collect|close>-<running|paying|done|failed>.
    // `running` is the first step, `paying` the last one still in progress.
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
    // The wait after Place bet / Open trade at each of its states, over the ticket:
    // wait-<secure|borrow|place|done|failed|lost|fresh|spent>[-bet]. `fresh` waits 42 s for a fresh price before the Deposit,
    // `spent` is the refusal of a spent price after it, counting down 42 s.
    const [, at, kindWord] = name.split("-");
    const kind = kindWord === "bet" ? "bet" : "trade";
    const events: WaitEvent[] =
      at === "fresh"
        ? [{ type: "progress", step: "secure", approving: false, freshPriceAt: fixtureNow + 42_000 }]
        : at === "spent"
          ? [
              { type: "progress", step: "borrow", approving: false },
              {
                type: "failed",
                borrowed: false,
                message: "Collector Crypt's price offer ran out. Press Continue to get a fresh one.",
                freshPriceAt: fixtureNow + 42_000,
              },
            ]
          : at === "secure"
            ? [{ type: "progress", step: "secure", approving: true }]
            : at === "borrow"
              ? [{ type: "progress", step: "borrow", approving: false }]
              : at === "place"
                ? [{ type: "progress", step: "place", approving: true }]
                : at === "done"
                  ? [{ type: "progress", step: "place", approving: false }, { type: "done" }]
                  : at === "failed"
                    ? [{ type: "failed", borrowed: false, message: "You declined in your wallet." }]
                    : [
                        { type: "progress", step: "place", approving: true },
                        { type: "failed", borrowed: true, message: "" },
                      ];
    const state = events.reduce(waitReduce, startWait(false));
    return (
      <>
        <TradeTicket
          reveal={reveal}
          limits={SPEC_LIMITS}
          busy
          error={undefined}
          onBorrow={() => {}}
          onBack={() => {}}
        />
        <CardWait
          state={state}
          kind={kind}
          amount="$15.61"
          walletName="Phantom"
          card={{ address: reveal.card.address, imageUrl: reveal.card.imageUrl, name: reveal.card.name }}
          plate={kind === "bet" ? "Up · $15.61" : "Long SOL · 3x · $15.61"}
          plateTone={kind === "bet" ? "profit" : undefined}
          figures={kind === "bet" ? ["Pays $24.14 on Up"] : ["Entry $71.21", "Liquidation $47.47"]}
          owedSplit={at === "lost" ? "$15.61 borrowed + $0.15 fee" : undefined}
          actions={
            at === "done"
              ? [{ label: "See your Card", onClick: () => {} }]
              : at === "lost"
                ? [
                    { label: "Repay ($15.76)", onClick: () => {} },
                    { label: "Sell Card to repay", onClick: () => {} },
                    { label: "Not now", onClick: () => {}, link: true },
                  ]
                : at === "fresh"
                  ? [{ label: "Back", onClick: () => {}, link: true }]
                  : at === "failed"
                    ? [{ label: "Back", onClick: () => {} }]
                    : at === "spent"
                      ? [
                          { label: "Continue", onClick: () => {} },
                          { label: "Back", onClick: () => {} },
                        ]
                      : []
          }
        />
      </>
    );
  }
  if (name === "rarity") {
    // The Rarity line of the rip for each tier, as it shows before the Reveal, side by side.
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
    // The light sweep (ticket 101): a main action at rest, disabled and busy (both flat), and the market's chance.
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
  if (name === "packs-share") return <PacksWithShare />;
  const home = HOME_SCREENS[name];
  if (home) return <HomeFixtureScreen {...home} />;
  if (name === "skeletons") {
    // Every loading state, one under the other: for the layout check and for looking at the shapes.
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
  if (name === "yours" || name === "yours-reload") {
    const now = new Date();
    const list = (
      <>
        <div className="stat-row totals3">
          <Tile label="Cards value" value={formatUsdc(1_243_350_000n)} />
          <Tile label="You owe" value={formatUsdc(145_840_000n)} />
          <Tile label="Positions" tone="profit" value="+$1.20" />
        </div>
        <YoursList
          rows={[
            longRow,
            shortRow,
            betRow,
            {
              kind: "loose-bet",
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
            ...ownedInEveryState(now),
          ]}
          now={BigInt(Math.floor(now.getTime() / 1000))}
        />
        <section className="yours-section" aria-labelledby="sec-sold">
          <h2 id="sec-sold" className="yours-heading">
            Sold<span className="yours-count">1</span>
          </h2>
          <ul className="yours-card">
            <SoldRow
              row={{
                card: "SOLDCARD",
                name: "2023 #181 Dragonair PSA 10 Mew EN-151",
                imageUrl: "/slab-glimmer-otter.webp",
                refund: "20700000",
                price: "51000000",
                at: 0,
                signature: DEV_SIGNATURE,
              }}
            />
          </ul>
        </section>
      </>
    );
    // A reload of Your Cards on the same rows: the skeleton first, then the list (QA 2026-11-27, defect 6). ?sizes=0 draws the
    // skeleton without the heights the list left last time, as before the fix.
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
// the recorded split questions name their ids as plain strings
const HOME_CONTENTS = { [HOME_PACK]: homeOnePiece } as HomeFixture["contents"];

/** A demo wallet that holds nothing: the header shows it and the footer's devnet strip offers starter funds. */
const FIXTURE_WALLET: AppWallet = {
  name: DEMO_WALLET_NAME,
  address: address("FEyMaoeTEPFw9ouWDqXzQs5BqRzmmJdXRsGpbaqsFTLB"),
  signTransaction: () => Promise.reject(new Error("The fixture wallet signs nothing.")),
};

/** The first screen's fixtures: the markets each one reads, and whether a wallet is connected (a visitor has none). */
const HOME_SCREENS: Record<string, { markets: FixtureMarkets; wallet?: true }> = {
  home: { markets: { state: "loaded", list: HOME_MARKETS } },
  "home-markets-loading": { markets: { state: "loading" } },
  "home-markets-none": { markets: { state: "none" } },
  "home-markets-error": { markets: { state: "error" } },
  "home-wallet": { markets: { state: "loaded", list: HOME_MARKETS }, wallet: true },
  // drawn for mainnet by its name (`fixtureNetwork`)
  "home-mainnet": { markets: { state: "loaded", list: HOME_MARKETS } },
};

/**
 * The first screen (ticket 122): the real app over a pack list and a pack recorded from devnet on 2026-12-02
 * (`test/fixtures/home/`), the fixture markets and, for `home-wallet`, a demo wallet with nothing in it.
 */
function HomeFixtureScreen({ markets, wallet }: { markets: FixtureMarkets; wallet?: true }) {
  const { chooseWallet } = useWallet();
  const [ready, setReady] = useState(false);
  // The answers are in place before the app mounts, so its first requests are already the fixture's.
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

/** The main page with the notice that something waits in Your Cards, over the real packs. */
function PacksWithShare() {
  const [packs, setPacks] = useState<Pack[]>();
  const [index, setIndex] = useState(1);
  useEffect(() => {
    fetch("/api/packs")
      .then((r) => r.json())
      .then((b: { packs?: Pack[] }) => setPacks(b.packs))
      .catch(() => undefined);
  }, []);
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

/** Your Cards loading on fixed rows: the skeleton from the last visit for a moment, then the list, whose shape and heights it keeps. */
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
