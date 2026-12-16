// @vitest-environment happy-dom
import { act } from "react";
import { renderToString } from "react-dom/server";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { POST as attest } from "../src/app/api/attest/route";
import { GET as ownMarkets } from "../src/app/api/pm/markets/route";
import BetsLayout from "../src/app/bets/layout";
import manifest from "../src/app/manifest";
import PredictionsLayout from "../src/app/predictions/layout";
import Discovery from "../src/app/tokens/page";
import { AccountMenu } from "../src/components/AccountMenu";
import { GuideOverview } from "../src/components/GuideOverview";
import { SiteFooter } from "../src/components/SiteFooter";
import { TradeTicket } from "../src/components/TradeTicket";
import { useNavItems } from "../src/components/useNav";
import { SPEC_LIMITS } from "../src/lib/borrow";
import { NETWORK } from "../src/lib/config";
import { builder } from "../src/lib/pm/settings";
import { offeredMarket } from "../src/server/offeredMarket";
import { createRoot, type Root, withData } from "./helpers/dataRoot";

vi.hoisted(() => {
  vi.stubEnv("NEXT_PUBLIC_NETWORK", "mainnet");
  vi.stubEnv("NEXT_PUBLIC_PM_CREATOR", "So11111111111111111111111111111111111111112");
});
vi.mock("next/navigation", async (actual) => ({
  ...(await actual<typeof import("next/navigation")>()),
  usePathname: () => "/",
  useRouter: () => ({ push: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("@/server/attestor", () => ({
  attestDraw: vi.fn(async () => ({ ok: true, transaction: "tx", draw: { player: "Ana" } })),
}));
vi.mock("@/server/referrals/runtime", () => ({ referralStore: () => undefined }));
vi.mock("../src/components/GuideProvider", () => ({
  useGuide: () => ({ openGuide: async () => "finished" }),
}));

const closeTime = Math.floor(Date.now() / 1000) + 3600;
let node: HTMLDivElement;
let root: Root;
const reads: string[] = [];
beforeEach(() => {
  reads.length = 0;
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) {
    this.setAttribute("open", "");
  };
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  vi.stubGlobal("fetch", async (url: string) => {
    reads.push(String(url));
    return Response.json({}, { status: 404 });
  });
  node = document.createElement("div");
  root = createRoot(node);
});
afterEach(() => {
  act(() => root.unmount());
  vi.unstubAllGlobals();
});

function Nav() {
  return (
    <ul>
      {useNavItems().map((item) => (
        <li key={item.tab}>{item.label}</li>
      ))}
    </ul>
  );
}

const screens = {
  "the tab bar": () => <Nav />,
  "the account menu": () => <AccountMenu address="Ana" defaultOpen />,
  "the home": () => <Discovery />,
  "the footer and its How it works link": () => <SiteFooter />,
  "How it works' overview of stories": () => <GuideOverview onPick={() => {}} onEnd={() => {}} />,
  "the Borrow sheet": () => (
    <TradeTicket
      reveal={{
        packType: "pokemon_25",
        buyback: 51_000_000n,
        buybackEndsAt: new Date((closeTime + 86400) * 1000),
        card: {
          address: "So11111111111111111111111111111111111111112",
          name: "Test Card",
          rarity: "Common",
          imageUrl: "/x.webp",
          insuredValue: 60,
        },
      }}
      busy={false}
      limits={SPEC_LIMITS}
      selection={{ tab: "predictions" }}
      error={undefined}
      onBorrow={() => {
        throw Error("unexpected borrow");
      }}
      onBack={() => {}}
    />
  ),
};

it.each(Object.entries(screens))(
  "on mainnet %s shows no prediction market, link or step",
  async (_, screen) => {
    expect(NETWORK).toBe("mainnet");
    const server = renderToString(withData(screen()));
    await act(async () => root.render(screen()));
    for (const html of [server, node.innerHTML]) {
      expect(html).not.toMatch(/predictions?\b|\bbets?\b|href="\/predictions|jup\.ag/i);
    }
    expect(reads.filter((path) => /\/api\/(pm|predict)\//.test(path))).toEqual([]);
  },
);

it.each([
  ["Predictions", PredictionsLayout],
  ["bet", BetsLayout],
])("on mainnet sends a %s screen to the home", (_, Layout) => {
  expect(() => Layout({ children: null })).toThrow(
    expect.objectContaining({ digest: expect.stringContaining(";/;") }),
  );
});

it("on mainnet the installed app's description and the pm-AMM setting say nothing of prediction markets", () => {
  expect(manifest().description).not.toMatch(/predictions?\b|\bbets?\b/i);
  expect(builder).toBeUndefined();
});

it("on mainnet keeps the Kasor feed empty even with a pm-AMM creator configured", async () => {
  const response = await ownMarkets();
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ markets: [] });
  expect(await offeredMarket("So11111111111111111111111111111111111111112")).toBeUndefined();
  expect(reads).toEqual([]);
});

it("on mainnet refuses a Draw that carries a bet, whatever the visitor's country", async () => {
  const draw = (body: Record<string, unknown>) =>
    new Request("http://x/api/attest", {
      method: "POST",
      body: JSON.stringify({ card: "C", player: "Ana", principal: "10", quote: {}, ...body }),
    });
  const refused = await attest(draw({ swap: { market: "M" } }));
  expect(refused.status).toBe(422);
  expect((await refused.json()).reason).toBe("predictions-not-offered");
  expect((await attest(draw({}))).status).toBe(200);
});
