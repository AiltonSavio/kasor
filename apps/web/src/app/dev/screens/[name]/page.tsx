"use client";

const DEV_SIGNATURE =
  "5UJFX1VSSLjxeSSTcEZdnuRgDY8S9BJa6eLRbFZ6oaZ8mMvMbTPA7G6m7M3f1s8S66D4he39WQa8SSGsvibdcV72";

import { address } from "@solana/kit";
import { notFound, useRouter, useSearchParams } from "next/navigation";
import { type ReactNode, use, useEffect, useState } from "react";
import { Editor } from "@/app/token-pack/preview/Editor";
import { BetSheet } from "@/components/BetSheet";
import { Button } from "@/components/Button";
import { NoCards } from "@/components/CardsScreen";
import { EmptyCards, SoldHistoryChip } from "@/components/EmptyCards";
import { HeldCard } from "@/components/HeldCard";
import { MarketPanel } from "@/components/MarketPanel";
import { MarketView } from "@/components/MarketScreen";
import { OwnedScreen } from "@/components/OwnedScreen";
import { PackArt } from "@/components/PackArt";
import { PendingPacks } from "@/components/PendingPacks";
import { PositionCard } from "@/components/PositionCard";
import { PositionGroups, YourPositions } from "@/components/PositionsScreen";
import { MarketFeed, PredictionsHead, type PredictionsView } from "@/components/PredictionsBoard";
import { useRip } from "@/components/RipProvider";
import { SaleConfirm } from "@/components/SaleConfirm";
import { ShareCardButton } from "@/components/ShareCardButton";
import { SiteHeader } from "@/components/SiteHeader";
import { TokenPaySheet } from "@/components/TokenPaySheet";
import { type TradeSelection, TradeTicket } from "@/components/TradeTicket";
import { YoursBanner } from "@/components/YoursBanner";
import { YoursCollection } from "@/components/YoursCollection";
import { SPEC_LIMITS } from "@/lib/borrow";
import type { CustodyQuote } from "@/lib/cc";
import { unfinishedCheckout } from "@/lib/checkout/tokenJourney";
import { emptyCardsInvite } from "@/lib/emptyCards";
import type { Reveal } from "@/lib/flow";
import type { SoldRecord } from "@/lib/history";
import { accentFor, CATEGORIES, categoryOf, MIXED, type Pack, packName } from "@/lib/packs";
import { LIST_MARKETS, PM_NOW, pmMarket } from "@/lib/pm/fixtureMarkets";
import { historyOf, type Trade } from "@/lib/pm/history";
import { yesPrice } from "@/lib/pm/market";
import { buildTitle } from "@/lib/pm/rules";
import { POUCH_PRICES } from "@/lib/pouches";
import { SCENE_CATEGORIES } from "@/lib/pouchFace";
import { devChoices } from "@/lib/predict/devData";
import type { StoredBet } from "@/lib/predict/store";
import { saleOffer } from "@/lib/sale";
import { closedFacts, venueOf } from "@/lib/shareCard";
import { DEMO_WALLET_NAME } from "@/lib/wallet/names";
import type { AppWallet } from "@/lib/wallet/types";
import type { OwnedRow, YoursRow } from "@/lib/yoursSections";
import homePacks from "../../../../../test/fixtures/home/packs.json";
import { STATES as TOKEN_PAY } from "../../../../../test/fixtures/token-pay";
import { betRow, longRow, owned, shortRow } from "../../../../../test/fixtures/yours-rows";
import { HERON, PUNCH, SOLD_FOX, TOKEN_NOW, TOKENS, TWELVE } from "../../../../../test/fixtures/yours-token";
import { Connected, EntryFixture, PagesFixture, studioDesign } from "../../creator-fixtures";
import { answerFetch } from "../../fixtureFetch";
import { InspectionFixture } from "../../InspectionFixture";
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
if (typeof window !== "undefined" && !(window as { __fixturePackFetch?: boolean }).__fixturePackFetch) {
  (window as { __fixturePackFetch?: boolean }).__fixturePackFetch = true;
  answerFetch((url) => screenFixtureAnswer(location.pathname, url));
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

function PmTicketFixture() {
  const [selection, onSelect] = useState<TradeSelection>({ tab: "predictions" });
  return (
    <TradeTicket
      reveal={{
        ...reveal,
        buyback: 26_350_000n,
        buybackEndsAt: new Date((PM_NOW + 12 * 3600) * 1000),
      }}
      limits={SPEC_LIMITS}
      busy={false}
      error={undefined}
      onBorrow={() => {}}
      onBack={() => {}}
      pmFixture={{
        markets: PM_MARKETS,
        now: BigInt(PM_NOW),
        history: historyOf(FIXTURE_TRADES, {
          start: PM_NOW - 4 * 3600,
          seed: 0.5,
          now: { at: PM_NOW, yes: PM_MARKETS[0] ? yesPrice(PM_MARKETS[0], PM_NOW) : 0.5 },
        }),
      }}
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

function FixtureYourBet({ only }: { only: string }) {
  const rows = FIXTURE_POSITIONS.filter((r) => r.market === only);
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

function PredictionsFixture({ opened }: { opened: PredictionsView }) {
  const [view, setView] = useState(opened);
  return (
    <div className="page">
      <SiteHeader />
      <main className="cards-screen predictions-screen">
        <PredictionsHead view={view} positions={opened === "positions" ? 2 : undefined} onView={setView} />
        {view === "markets" ? (
          <MarketFeed fixture={{ markets: LIST_MARKETS, now: PM_NOW }} />
        ) : opened === "markets" ? (
          <YourPositions owner={undefined} restoring={false} holdings={undefined} connect={() => {}} />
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

function MarketFixture({ view }: { view: "open" | "sheet" }) {
  const [sheet, setSheet] = useState<{ side: "yes" | "no"; open: boolean } | undefined>(
    view === "open" ? undefined : { side: "yes", open: true },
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
    balance: 48_200_000n,
    connect: () => {},
    getUsdc: () => {},
    onBet: async () => ({ placed: false as const, maybe: false }),
    onPlaced: close,
    fundingReading: false,
  };
  const state = { kind: "open" as const, market };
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
        yours={view === "open" ? <FixtureYourBet only={market.market} /> : undefined}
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
  if (
    [
      "creator-no-wallet",
      "creator-tokens",
      "creator-loading",
      "creator-empty",
      "creator-denied",
      "creator-failed",
    ].includes(name)
  )
    return <EntryFixture name={name} />;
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
  const tokenPayState = [
    "token-pay-loading",
    "token-pay-list",
    "token-pay-refused",
    "token-pay-none",
    "token-pay-quoting",
    "token-pay-quote",
    "token-pay-thin",
    "token-pay-approving",
    "token-pay-failed",
    "token-pay-unknown",
    "token-pay-error",
  ].includes(name)
    ? TOKEN_PAY[name.slice("token-pay-".length)]
    : undefined;
  if (tokenPayState)
    return (
      <TokenPaySheet
        open
        state={tokenPayState}
        onPick={() => {}}
        onBack={() => {}}
        onSwap={() => {}}
        onRetry={() => {}}
        onClose={() => {}}
      />
    );
  if (PACK_OR_PUMP_FIXTURES.includes(name)) return <PackOrPumpFixture name={name} />;
  if (CARD_CHECKOUT_FIXTURES.includes(name)) return <CardCheckoutFixture name={name} reveal={otter} />;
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
      <InspectionFixture reveal={otter}>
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
  if (name === "pm-markets") return <PmTicketFixture />;
  if (name === "direct-bets-no-wallet") return <PredictionsFixture opened="markets" />;
  if (name === "market") return <MarketFixture view="open" />;
  if (name === "market-sheet") return <MarketFixture view="sheet" />;
  if (name === "positions") return <PredictionsFixture opened="positions" />;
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
  if (name === "predict-list" || name === "predict-event") {
    const nowSec = BigInt(Math.floor(Date.now() / 1000));
    const choices = devChoices(nowSec);
    const common = {
      reveal,
      limits: SPEC_LIMITS,
      busy: false,
      error: undefined,
      onBorrow: () => {},
      onBack: () => {},
    };
    const base = { tab: "predictions" as const, now: nowSec };
    const preview = {
      ...base,
      feed: "ready" as const,
      choices,
      ...(name === "predict-event" ? { eventId: "g1", outcomeKey: "g1-a:yes" } : {}),
    };
    return <TradeTicket {...common} preview={preview} />;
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
  if (name === "yours-pending") {
    return (
      <YoursFixture
        rows={[{ ...owned, windowEndsAt: undefined, unpriced: true, value: 0n }]}
        now={700n}
        banners={
          <PendingPacks
            shown={new Set()}
            now={700_000}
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
  if (name === "yours-long" || name === "yours") {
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

const HOME_PACKS = homePacks.packs as Pack[];

const FIXTURE_WALLET: AppWallet = {
  name: DEMO_WALLET_NAME,
  address: address("FEyMaoeTEPFw9ouWDqXzQs5BqRzmmJdXRsGpbaqsFTLB"),
  signTransaction: () => Promise.reject(new Error("The fixture wallet signs nothing.")),
};

function YoursFixture({
  rows,
  origins = new Map(),
  sold,
  banners,
  now = TOKEN_NOW,
}: {
  rows: YoursRow[];
  origins?: ReadonlyMap<string, string>;
  sold?: SoldRecord[];
  banners?: ReactNode;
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
