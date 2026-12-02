import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { TokenPaySheet } from "../src/components/TokenPaySheet";
import { showsNeverShown } from "../src/lib/playerWords";
import { type SheetState, SWAP_FAILED, SWAP_UNKNOWN } from "../src/lib/tokenPay";
import { ATTRIBUTION } from "../src/server/tokenVerdicts";
import { STATES } from "./fixtures/token-pay";

const render = (state: SheetState) =>
  renderToStaticMarkup(
    <TokenPaySheet
      open
      state={state}
      onPick={() => undefined}
      onBack={() => undefined}
      onSwap={() => undefined}
      onRetry={() => undefined}
      onClose={() => undefined}
    />,
  );
const text = (html: string) =>
  html
    .replace(/<[^>]+>/g, " ")
    .replace(/&#x27;/g, "'")
    .replace(/\s+/g, " ");

describe("the Pay with another token sheet", () => {
  it("lists the tokens can pay first, each with its value, verdict and reason, and attributes CoinGecko beside them", () => {
    const html = render(STATES.list as SheetState);
    const t = text(html);
    expect(t.indexOf("SOL")).toBeLessThan(t.indexOf("TROLL"));
    expect(t.indexOf("TROLL")).toBeLessThan(t.indexOf("XORA"));
    expect(t).toContain("Can pay");
    expect(t).toContain("Thin market");
    expect(t).toContain("Can't pay");
    expect(t).toContain("You're $12.20 short of this $25.00 pack.");
    expect(html).toContain(`href="${ATTRIBUTION.url.replace(/&/g, "&amp;")}"`);
    expect(t).toContain("Data powered by");
    expect(html).toContain('<img src="/coingecko-api.svg" alt="CoinGecko API"');
  });

  it("lets the Player pick a token that can pay or whose market is thin, never one that can't pay", () => {
    const rows = render(STATES.list as SheetState).match(/<(button|div) [^>]*class="tp-row[^"]*"/g) ?? [];
    expect(rows.map((r) => r.startsWith("<button"))).toEqual([true, true, false]);
  });

  it("says before the first approval that there are two", () => {
    for (const state of ["list", "quote"])
      expect(text(render(STATES[state]))).toContain(
        "Two approvals: first the swap into USDC, then the pack.",
      );
  });

  it("quotes what is spent at most, what USDC comes in, the most it can slip and the pack's price", () => {
    const t = text(render(STATES.quote));
    expect(t).toContain("You spend At most 0.1706 SOL");
    expect(t).toContain("You get 12.20 USDC");
    expect(t).toContain("Most it can slip 1%");
    expect(t).toContain("Pack price $25.00");
    expect(t).toContain("Swap SOL and rip");
    expect(t).toContain("Data powered by");
  });

  it("for an exact-in sale, says the least USDC it pays, that the rest stays in the wallet, and how far it moves the price", () => {
    const t = text(render(STATES.thin));
    expect(t).toContain("You spend 2,550.76 TROLL");
    expect(t).toContain("You get At least 12.38 USDC");
    expect(t).toContain("Anything above the gap stays in your wallet as USDC.");
    expect(t).toContain("This sale moves its price 2.7%.");
  });

  it("while the wallet is asked, says the pack is the second approval and offers no way back", () => {
    const html = render(STATES.approving);
    expect(text(html)).toContain("Approve the swap in your wallet. The pack is the second approval.");
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*>Pick another token/);
  });

  it("says a failed swap paid nothing and offers another token", () => {
    const t = text(render(STATES.failed));
    expect(t).toContain(SWAP_FAILED);
    expect(t).toContain("Pick another token");
  });

  it("never offers a payment when the swap may have landed", () => {
    const t = text(render(STATES.unknown));
    expect(t).toContain(SWAP_UNKNOWN);
    expect(t).not.toContain("Swap");
    expect(t).not.toContain("Pick another token");
  });

  it.each(Object.keys(STATES))(
    "names no other company and holds none of the words a Player never reads (%s)",
    (name) => {
      const t = text(render(STATES[name] as SheetState));
      expect(t).not.toMatch(/collector/i);
      expect(showsNeverShown(t)).toBe(false);
    },
  );
});
