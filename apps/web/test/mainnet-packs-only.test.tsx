import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";

vi.mock("@/lib/config", async (actual) => ({
  ...(await actual<typeof import("@/lib/config")>()),
  NETWORK: "mainnet",
}));
vi.mock("next/headers", () => ({ headers: async () => new Headers() }));
vi.mock("@/server/tokenPack/published", () => ({ canonicalPage: async () => undefined }));

import Bets from "@/app/bets/[card]/[loan]/page";
import Trade from "@/app/cards/[card]/trade/page";
import Checkout from "@/app/checkout/page";
import Demo from "@/app/developers/checkout/demo/page";
import Developers from "@/app/developers/checkout/page";
import Loan from "@/app/loan/[card]/page";
import SplitPack from "@/app/packs/[code]/split/page";
import Predictions from "@/app/predictions/[[...path]]/page";
import Split from "@/app/splits/[address]/page";
import { GuideOverview } from "@/components/GuideOverview";
import { ShownOffers } from "@/components/PageOffers";
import { SiteFooter } from "@/components/SiteFooter";
import { navItems } from "@/lib/navigation";
import { tokenPageAvailability } from "@/server/tokenPack/pageActions";

it("mainnet navigation, footer and overview offer Packs even with all creator switches on", () => {
  const html = renderToStaticMarkup(
    <ShownOffers offers={{ split: true, borrow: true, ripAgain: true }}>
      <SiteFooter />
      <GuideOverview onPick={() => {}} onEnd={() => {}} />
    </ShownOffers>,
  );
  expect(html).toContain("Rip a pack");
  expect(html).toContain("Your Cards");
  expect(navItems("/").map((item) => item.label)).toEqual([
    "Packs",
    "Tokens",
    "Your Cards",
    "Your communities",
  ]);
  expect(html.match(/borrow|rip again|split|prediction|perps|\btrade\b|developers|checkout/gi)).toBeNull();
  expect(tokenPageAvailability("mainnet", true)).toEqual({ split: false, lending: false });
});

const params = Promise.resolve({ card: "A", loan: "B", code: "pack", address: "C", path: [] });
const searchParams = Promise.resolve({ token: "So11111111111111111111111111111111111111112" });
it.each([
  ["trade", Trade],
  ["predictions", () => Predictions({ params })],
  ["split", () => Split({ params })],
  ["split a Pack", () => SplitPack({ params, searchParams })],
  ["checkout", Checkout],
  ["developers", Developers],
  ["demo", Demo],
] as const)("redirects %s home", async (_, page) => {
  await expect(async () => page()).rejects.toMatchObject({
    digest: expect.stringMatching(/^NEXT_REDIRECT;[^;]+;\/;/),
  });
});

it.each([
  ["loan", Loan],
  ["bets", Bets],
] as const)("mainnet redirects %s to the Card", async (_, page) => {
  await expect(page({ params })).rejects.toMatchObject({
    digest: expect.stringMatching(/^NEXT_REDIRECT;[^;]+;\/cards\/A;/),
  });
});

it("refuses direct requests for developer materials", async () => {
  const request = new Request("https://kasor.app/developers/checkout.md");
  const { GET } = await import("@/app/developers/checkout/package/[file]/route");
  expect.soft((await GET(request, { params: Promise.resolve({ file: "index.ts" }) })).status).toBe(404);
  expect.soft((await import("@/app/developers/checkout.md/route")).GET(request).status).toBe(404);
  expect.soft((await import("@/app/llms.txt/route")).GET(request).status).toBe(404);
});

it.each(["session", "credit"])("refuses demo POST %s before contacting checkout", async (action) => {
  const { POST } = await import("@/app/api/checkout/[...path]/route");
  const session = "a".repeat(32);
  const handle = vi.fn(async () => Response.json({ session: { id: session }, receipt: { state: "kept" } }));
  vi.stubGlobal(Symbol.for("kasor.checkout"), { routes: { handle } });
  vi.stubEnv("CHECKOUT_DEMO_KEY", "demo-test");
  try {
    const request = new Request(`https://kasor.app/api/checkout/demo/${action}`, {
      method: "POST",
      body: JSON.stringify(
        action === "session" ? { returnUrl: "https://kasor.app/developers/checkout/demo" } : { session },
      ),
    });
    expect((await POST(request)).status).toBe(404);
    expect(handle).not.toHaveBeenCalled();
  } finally {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  }
});

it("refuses the Split and lending APIs before reading a wallet", async () => {
  const request = new Request("https://kasor.app/");
  const results = await Promise.all([
    (await import("@/app/api/split/[address]/route")).GET(request, { params }),
    (await import("@/app/api/split/list/route")).GET(request),
    (await import("@/app/api/split/mine/route")).GET(request),
    (await import("@/app/api/split/prices/route")).GET(request),
    (await import("@/app/api/split/open/route")).POST(request.clone()),
    (await import("@/app/api/attest/capabilities/route")).GET(),
    (await import("@/app/api/attest/card/route")).POST(request.clone()),
    (await import("@/app/api/attest/preflight/route")).POST(request.clone()),
  ]);
  expect(results.map((r) => r.status)).toEqual(Array(8).fill(404));
});

it("the Attestor itself refuses before resolving a signing key on mainnet", async () => {
  const { attestDraw } = await import("@/server/attestor");
  const { REAL_QUOTE } = await import("../../service/test/support");
  expect(
    await attestDraw({
      player: "Ana",
      card: "C",
      principal: "10",
      quote: REAL_QUOTE,
      termsVersion: 1,
      maxFee: "1",
      minDeadline: "0",
    }),
  ).toMatchObject({ ok: false, kind: "refused", reason: "borrowing-unavailable" });
});
