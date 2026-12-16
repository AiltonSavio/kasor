import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { UnfinishedCheckouts } from "../src/components/tokens/UnfinishedCheckouts";
import type { PublicSessionView } from "../src/lib/checkout/session";
import { tokenCheckoutsOfRead } from "../src/lib/data/checkout";
import { newDataClient } from "../src/lib/data/client";
import type { PurchaseView } from "../src/lib/purchaseView";
import { coveredByCheckout } from "../src/lib/yoursBanners";
import { withData } from "./helpers/dataRoot";

const WALLET = "CarlaWallet1111111111111111111111111111111";
const PUNCH = "PunchMint1111111111111111111111111111111111";

const session = (over: Partial<PublicSessionView>): PublicSessionView => ({
  id: "s1",
  kind: "public",
  state: "paid",
  destination: PUNCH,
  wallet: WALLET,
  source: "page",
  packs: ["pokemon_25"],
  pack: { code: "pokemon_25", price: "25000000", signature: "sig" },
  ...over,
});

function draw(sessions: PublicSessionView[]) {
  const client = newDataClient();
  client.setQueryData(tokenCheckoutsOfRead(WALLET).queryKey, sessions);
  return renderToStaticMarkup(withData(<UnfinishedCheckouts wallet={WALLET} />, client));
}

describe("Carla's unfinished Purchases on Your Cards", () => {
  it("stand as a banner each, its words beside a Continue to the token page's wait while the Pack opens", () => {
    const html = draw([session({})]);
    expect(html).toContain("Your Pack is paid for and opening.");
    expect(html).toMatch(/class="yours-banner"/);
    expect(html).toContain(
      '<a class="btn primary small" href="/?token=PunchMint1111111111111111111111111111111111&amp;pack=pokemon_25&amp;session=s1">Continue</a>',
    );
  });

  it("send a Continue on a revealed Card to that Card's screen with its choices", () => {
    const card = {
      address: "Card1111111111111111111111111111111111111111",
      name: "2026 #120 Sabo PSA 10",
      imageUrl: null,
    };
    const html = draw([session({ state: "revealed", card })]);
    expect(html).toContain("2026 #120 Sabo PSA 10 waits: keep it or sell it.");
    expect(html).toContain(`href="/cards/${card.address}?session=s1">Continue</a>`);
  });

  it("draw nothing when no Purchase waits", () => {
    expect(draw([])).toBe("");
  });
});

describe("one banner per Purchase", () => {
  const purchase = (over: Partial<PurchaseView>): PurchaseView => ({
    id: "p1",
    revision: 1,
    network: "devnet",
    wallet: WALLET,
    packType: "pokemon_25",
    createdAt: 0,
    updatedAt: 0,
    payment: "paid",
    signature: "sig",
    chain: { seen: "finalized", error: false },
    locksWallet: false,
    overdue: false,
    ...over,
  });

  it("leaves a paid Pack to its token checkout's banner when the checkout waits for a step", () => {
    expect(coveredByCheckout([session({})], purchase({}))).toBe(true);
  });

  it("leaves a Pack whose payment is still confirming to its checkout's banner", () => {
    const opened = session({ state: "opened", pack: undefined, confirming: { code: "pokemon_25" } });
    expect(coveredByCheckout([opened], purchase({ payment: "accepted", signature: undefined }))).toBe(true);
  });

  it("leaves a paid Pack that cannot open now to its own notice, which names the refund and the payment", () => {
    const stuck = { kind: "not-opened" as const, tryUntil: 7_200_000, refundBy: 11_400_000 };
    expect(coveredByCheckout([session({ stuck })], purchase({ overdue: true, stuck }))).toBe(false);
    expect(draw([session({ stuck })])).toBe("");
  });

  it("keeps the notice of a Pack bought outside a token checkout, or whose checkout no longer waits", () => {
    expect(coveredByCheckout([], purchase({}))).toBe(false);
    expect(coveredByCheckout([session({ state: "kept" })], purchase({}))).toBe(false);
    expect(coveredByCheckout([session({})], purchase({ signature: "other" }))).toBe(false);
  });
});
