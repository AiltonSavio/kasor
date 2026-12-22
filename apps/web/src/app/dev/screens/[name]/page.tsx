"use client";

const DEV_SIGNATURE =
  "5UJFX1VSSLjxeSSTcEZdnuRgDY8S9BJa6eLRbFZ6oaZ8mMvMbTPA7G6m7M3f1s8S66D4he39WQa8SSGsvibdcV72";

import { address } from "@solana/kit";
import { notFound, useRouter, useSearchParams } from "next/navigation";
import { type ReactNode, use, useEffect, useState } from "react";
import { Editor } from "@/app/token-pack/preview/Editor";
import { Button } from "@/components/Button";
import { NoCards } from "@/components/CardsScreen";
import { EmptyCards, SoldHistoryChip } from "@/components/EmptyCards";
import { HeldCard } from "@/components/HeldCard";
import { OwnedScreen } from "@/components/OwnedScreen";
import { PackArt } from "@/components/PackArt";
import { PendingPacks } from "@/components/PendingPacks";
import { useRip } from "@/components/RipProvider";
import { SaleConfirm } from "@/components/SaleConfirm";
import { ShareCardButton } from "@/components/ShareCardButton";
import { SiteHeader } from "@/components/SiteHeader";
import { TokenPaySheet } from "@/components/TokenPaySheet";
import { TradeTicket } from "@/components/TradeTicket";
import { MintStore } from "@/components/tokens/MintStore";
import { useHidden } from "@/components/useHidden";
import { WalletChoices } from "@/components/WalletChoices";
import { YoursBanner } from "@/components/YoursBanner";
import { YoursCollection } from "@/components/YoursCollection";
import { SPEC_LIMITS } from "@/lib/borrow";
import type { CustodyQuote } from "@/lib/cc";
import { unfinishedCheckout } from "@/lib/checkout/tokenJourney";
import { emptyCardsInvite } from "@/lib/emptyCards";
import type { Reveal } from "@/lib/flow";
import type { SoldRecord } from "@/lib/history";
import { accentFor, CATEGORIES, categoryOf, MIXED, type Pack, packName } from "@/lib/packs";
import { pouchArtPath } from "@/lib/pouchArt";
import { POUCH_PRICES } from "@/lib/pouches";
import { SCENE_CATEGORIES } from "@/lib/pouchFace";
import { mintPath } from "@/lib/routes";
import { saleOffer } from "@/lib/sale";
import { closedFacts, venueOf } from "@/lib/shareCard";
import { DEMO_WALLET_NAME } from "@/lib/wallet/names";
import type { AppWallet } from "@/lib/wallet/types";
import type { OwnedRow, YoursRow } from "@/lib/yoursSections";
import homePacks from "../../../../../test/fixtures/home/packs.json";
import { STATES as TOKEN_PAY } from "../../../../../test/fixtures/token-pay";
import { longRow, owned, shortRow } from "../../../../../test/fixtures/yours-rows";
import { HERON, PUNCH, SOLD_FOX, TOKEN_NOW, TOKENS, TWELVE } from "../../../../../test/fixtures/yours-token";
import { Connected, EntryFixture, PagesFixture, studioDesign } from "../../creator-fixtures";
import { answerFetch } from "../../fixtureFetch";
import { InspectionFixture } from "../../InspectionFixture";
import { YoursLoad } from "../../YoursLoad";
import { CARD_CHECKOUT_FIXTURES, CardCheckoutFixture } from "./card-checkout-fixtures";
import { fixtureCardAddress, screenFixtureAnswer } from "./fixtureReads";
import { HomeFixture } from "./home-fixtures";
import { isMyTokensFixture, MyTokensFixture } from "./my-tokens-fixtures";
import { isRibbonFixture, RibbonFixture } from "./ribbon-fixtures";
import { isShelfFixture, ShelfFixture } from "./shelf-fixtures";
import { isSplitFixture, SplitFixture } from "./split-fixtures";
import { ToastFixture } from "./toast-fixtures";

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

export default function Page({ params }: { params: Promise<{ name: string }> }) {
  const { name } = use(params);
  if (process.env.NODE_ENV === "production") notFound();
  const hidden = useHidden();
  const router = useRouter();
  const rip = useRip();
  const search = useSearchParams();
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  useEffect(() => {
    if (!mounted || name !== "studio-catalogue") return;
    const fields = document.getElementById("studio-inputs");
    const heading = fields?.querySelector(".studio-offer-heading");
    if (fields && heading)
      fields.scrollTop = heading.getBoundingClientRect().top - fields.getBoundingClientRect().top;
  }, [mounted, name]);
  if (!mounted) return null;
  if (
    [
      "token-layout-default",
      "token-layout-gallery",
      "token-layout-compare",
      "token-layout-showcase",
    ].includes(name)
  )
    return <MintStore mint={studioDesign.draft.mint} />;
  if (isShelfFixture(name)) return <ShelfFixture name={name} />;
  if (name === "wallet-link")
    return (
      <WalletChoices
        origin="https://kasor.app"
        path={mintPath(fixtureCardAddress, "yu07w_vortex_25", { details: true, entrance: "telegram" })}
        token={{ symbol: "WIF", name: "dogwifhat", image: "/dev/token-logos/wif.png" }}
        pack={{ name: "Pokémon Meadow", price: 25, art: pouchArtPath(25, "pokemon") }}
      />
    );
  if (isSplitFixture(name)) {
    if (hidden.includes("split")) notFound();
    return <SplitFixture name={name} />;
  }
  if (name === "ticket" && hidden.includes("perps")) notFound();
  if (name.startsWith("held") && hidden.includes("borrow")) notFound();
  const lending = !hidden.includes("borrow");
  if (isRibbonFixture(name)) return <RibbonFixture name={name} />;
  if (name === "home") return <HomeFixture packs={HOME_PACKS} />;
  if (isMyTokensFixture(name)) return <MyTokensFixture name={name} />;
  if (
    [
      "your-pages",
      "your-pages-one",
      "your-pages-empty",
      "your-pages-declined",
      "your-pages-drafts",
      "your-pages-no-drafts",
      "your-pages-new",
      "your-pages-unpayable",
    ].includes(name)
  )
    return (
      <PagesFixture
        declined={name === "your-pages-declined"}
        unsigned={name === "your-pages-new"}
        drafts={name === "your-pages-drafts" || name === "your-pages-no-drafts"}
        one={name === "your-pages-one" || name === "your-pages-unpayable"}
        unpayable={name === "your-pages-unpayable"}
        empty={name === "your-pages-empty" || name === "your-pages-new" || name === "your-pages-no-drafts"}
      />
    );
  if (
    [
      "creator-no-wallet",
      "creator-tokens",
      "creator-loading",
      "creator-empty",
      "creator-denied",
      "creator-squads",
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
            tab={name === "studio-sheet" ? "Design" : name === "studio-catalogue" ? "Packs" : undefined}
            device={name === "studio-laptop" ? "Laptop" : "Phone"}
          />
        </main>
      </Connected>
    );
  if (name === "not-found") notFound();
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
    "token-pay-no-funds",
    "token-pay-short-usdc",
    "token-pay-list",
    "token-pay-refused",
    "token-pay-refused-only",
    "token-pay-refused-no-usdc",
    "token-pay-refused-covered",
    "token-pay-short",
    "token-pay-moved",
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
          lending={{ borrow: lending, ripAgain: lending }}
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
          lending={{ borrow: lending, ripAgain: lending }}
          onBorrow={() => {}}
        />
      </InspectionFixture>
    );
  }
  if (name === "held") {
    return <HeldCard reveal={otter} busy={false} onBorrow={() => {}} onTakeBack={() => {}} />;
  }
  if (name === "held-refused") {
    return (
      <HeldCard
        reveal={otter}
        busy={false}
        refusal="The approval took too long and the transaction expired. Nothing was charged."
        onBorrow={() => {}}
        onTakeBack={() => {}}
      />
    );
  }
  if (name === "held-no-borrow") {
    return (
      <HeldCard
        reveal={otter}
        busy={false}
        reason="Borrowing is unavailable. You can take your Card back."
        onTakeBack={() => {}}
      />
    );
  }
  if (name === "yours-no-wallet") {
    return (
      <div className="page">
        <SiteHeader />
        <main className="cards-screen">
          <h1 className="screen-title">Your Cards</h1>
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
    const venue = q.has("none") ? undefined : venueOf({ trade });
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
  if (name === "toasts" || name === "toasts-sheet") return <ToastFixture sheet={name === "toasts-sheet"} />;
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
              ...owned,
              card: "Whale11111111111111111111111111111111111111",
              name: "Tidal Whale PSA 10",
              imageUrl: "/slab-whale.webp",
              borrowable: true,
              windowEndsAt: new Date(now.getTime() + 86400000),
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
          <h1 className="screen-title">Your Cards</h1>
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
        <h1 className="screen-title">Your Cards</h1>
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
