import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { TOKEN_CHECKOUT_FIXTURES as fixtures } from "@/app/dev/token-checkout/fixtures";
import { type TokenCheckoutProps, TokenCheckoutView } from "@/components/tokens/TokenCheckoutView";
import { journeyScreen } from "@/lib/checkout/tokenJourney";

const show = (props: Partial<TokenCheckoutProps>) =>
  renderToStaticMarkup(<TokenCheckoutView {...fixtures.pay} {...props} />);

it("keeps the actual payment and its Explorer link with the kept Card even if the Pack price changes", () => {
  const signature = "5".repeat(88);
  const screen = journeyScreen({
    session: {
      kind: "public",
      state: "kept",
      id: "a".repeat(32),
      source: "direct",
      wallet: "Ana",
      destination: fixtures.pay.mint,
      packs: ["onepiece"],
      pack: { code: "onepiece", price: "21000000", signature },
      card: { address: "card", name: "Ana’s Otter", imageUrl: null },
    },
    holdsSecret: false,
    swapsLive: false,
  });
  const html = show({ screen });
  expect(html).toContain("Ana’s Otter is yours");
  expect(html).toContain("No sale was made");
  expect(html).toContain("$21.00");
  expect(html).toContain(`explorer.solana.com/tx/${signature}`);
  expect(html).not.toContain("Swap into");
});

it("offers only the USDC payment after a swap and spells out the fallback when conversion is off", () => {
  const recovered = show({ swapped: true, balance: 31_000_000n });
  expect(recovered).toContain("31.00 USDC");
  expect(recovered).toContain("Only the Pack payment remains");
  expect(recovered).not.toContain("Pay with another token");
  const devnet = show({ swapsLive: false, balance: 4_000_000n });
  expect(devnet).toMatch(/disabled[^>]*>[^<]*Rip|disabled.*Rip ·/);
  expect(devnet).toContain("No token swap");
  expect(devnet).toContain(fixtures.pay.mint);
  const noRoute = show({ ...fixtures.reveal, tokenSale: undefined });
  expect(noRoute).not.toContain("Sell for BONK");
  expect(noRoute).toMatch(/class="btn secondary"[^>]*>Sell for USDC/);
});

it("still accounts for a completed input swap when the Pack disappears before payment", () => {
  const html = show({
    screen: { kind: "failed", message: "Pack unavailable" },
    swapped: true,
    balance: 31_000_000n,
  });
  expect(html).toContain("31.00 USDC");
  expect(html).toContain("Your swap went through");
  expect(html).not.toContain("Pay with another token");
});

it("shows the quoted network fee apart from what the trade returns", () => {
  const { quote } = fixtures.swap;
  if (!quote) throw new Error("missing swap fixture");
  const html = show({ ...fixtures.swap, quote: { ...quote, feeLamports: 12500 } });
  expect(html).toContain("0.0000125 SOL");
  expect(html).toContain("Jupiter");
});

it("shows the exact approval minimum and final token gain, with separate payment, sale and swap receipts", () => {
  const { quote } = fixtures.swap;
  const { screen } = fixtures.done;
  if (!quote || screen.kind !== "done" || !screen.swap || !screen.paid)
    throw new Error("missing swap receipt");
  const terms = show({ ...fixtures.swap, quote: { ...quote, minOut: 161_700_000_071n } });
  expect(terms).toContain("1,617,000.00071 BONK");
  const html = show({
    ...fixtures.done,
    screen: { ...screen, swap: { ...screen.swap, amount: 9_007_199_254_740_993n } },
  });
  expect(html).toContain("90,071,992,547.40993 BONK");
  for (const signature of [screen.paid.signature, screen.saleSignature, screen.swap.signature])
    expect(html).toContain(`explorer.solana.com/tx/${signature}`);
});
