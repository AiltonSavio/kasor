import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { AnyTokenLine, type Purpose, TokenPaySheet } from "../src/components/TokenPaySheet";
import { type SheetState, SWAP_FAILED, SWAP_UNKNOWN } from "../src/lib/tokenPay";
import { SEAT_STATES, STATES } from "./fixtures/token-pay";
import { showsNeverShown } from "./helpers/playerWords";

const render = (state: SheetState, purpose: Purpose = "pack", payable = true, swaps = true) =>
  renderToStaticMarkup(
    <TokenPaySheet
      open
      purpose={purpose}
      payable={payable}
      swaps={swaps}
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

describe("the Pay with a token you hold sheet (S1, Ailton's pick)", () => {
  it("leads with the gap as one figure, then lists the tokens can pay first, and attributes CoinGecko beside them", () => {
    const html = render(STATES.list as SheetState);
    const t = text(html);
    expect(t.indexOf("SOL")).toBeLessThan(t.indexOf("TROLL"));
    expect(t.indexOf("TROLL")).toBeLessThan(t.indexOf("XORA"));
    expect(t).toContain("Can pay");
    expect(t).toContain("Thin market");
    expect(t).toContain("Can't pay");
    expect(t).toContain("$12.20 to cover $25.00 pack · $12.80 in USDC");
    expect(html).not.toContain("coingecko-api.svg");
    expect(html).toContain(">Price data by CoinGecko</a>");
  });

  it("lets the Player pick a token that can pay or whose market is thin, never one that can't pay", () => {
    const rows = render(STATES.list as SheetState).match(/<(button|div) [^>]*class="tp-row[^"]*"/g) ?? [];
    expect(rows.map((r) => r.startsWith("<button"))).toEqual([true, true, false]);
  });

  it("shows each token as a picker row: its picture, symbol and verdict, what is held and its value; a reason only where it can't pay", () => {
    const html = render(STATES.list as SheetState);
    const t = text(html);
    expect(html).toContain(
      '<img class="tp-icon" src="https://coin-images.coingecko.com/coins/images/21629/large/solana.jpg?1696520989" alt=""',
    );
    expect(t).toContain("SOL Can pay 0.5541 $40.00");
    expect(t).toContain("TROLL Thin market 640 $40.00");
    expect(t).toContain("XORA Can't pay 9,950 $40.00 Its market opened 20 hours ago");
    expect(t).not.toContain("Selling $12.40");
  });

  it("draws a token CoinGecko has no picture of by its first letter", () => {
    expect(render(STATES.list as SheetState)).toMatch(/<span class="tp-icon tp-mark"[^>]*>X<\/span>/);
  });

  it("says on the quote, before the first approval, that there are two", () => {
    expect(text(render(STATES.quote))).toContain(
      "Two approvals: first the swap, then the pack. If the pack fails after the swap, the USDC stays in your wallet.",
    );
  });

  it("quotes what is spent at most, what USDC comes in, the most it can slip and the pack's price", () => {
    const t = text(render(STATES.quote));
    expect(t).toContain("You spend 0.170569 At most · ≈ $12.20");
    expect(t).toContain("You get 12.20 USDC");
    expect(t).toContain("Most it can slip 1%");
    expect(t).toContain("Pack $25.00");
    expect(t).toContain("Swap SOL and rip");
    expect(t).toContain("Price data by CoinGecko");
  });

  it("for an exact-in sale, says the least USDC it pays, that the rest stays in the wallet, and how far it moves the price", () => {
    const t = text(render(STATES.thin));
    expect(t).toContain("You spend 2,551 ≈ $12.20");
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

describe("the line under Rip (R1, Ailton's pick)", () => {
  it("says what USDC the wallet holds and that any token pays the rest, beside two small token marks", () => {
    const html = renderToStaticMarkup(<AnyTokenLine held={12_800_000n} />);
    expect(text(html).trim()).toBe("$12.80 USDC · any token you hold pays the rest");
    expect(html.match(/<svg/g)).toHaveLength(2);
    expect(html).toContain('aria-hidden="true"');
  });
});

describe("the sheet on a Loan (ticket 113): one approval, the Repay instead of a pack", () => {
  const loanState = (state: SheetState) =>
    "report" in state
      ? ({
          ...state,
          report: { ...state.report, dueLocal: "$20.20", gap: "$12.20", heldLocal: "$8.00" },
        } as SheetState)
      : state;

  it("names what is owed, not a pack", () => {
    const t = text(render(loanState(STATES.list as SheetState), "loan"));
    expect(t).toContain("$12.20 to cover $20.20 owed · $8.00 in USDC");
    expect(t).not.toMatch(/pack/i);
  });

  it("says the swap and the Repay are one approval that lands whole or not at all, and swaps to repay", () => {
    const t = text(render(loanState(STATES.quote as SheetState), "loan"));
    expect(t).toContain("You owe $20.20");
    expect(t).toContain(
      "One approval: the swap and the Repay go together. If either fails, neither happens.",
    );
    expect(t).toContain("Swap SOL and repay");
    expect(t).not.toMatch(/two approvals|pack/i);
  });
});

describe("the same sheet paying a Pack Split seat (T4, Ailton's pick)", () => {
  it("is titled for the seat and covers the whole seat, its USDC price beside it", () => {
    const t = text(render(SEAT_STATES.list as SheetState, "seat"));
    expect(t).toContain("Pay your seat with a token");
    expect(t).toContain("$6.36 to cover 6.36 USDC seat · its price stays in USDC");
  });

  it("asks one approval of a member: the swap and the seat go together", () => {
    const t = text(render(SEAT_STATES.quote as SheetState, "seat"));
    expect(t).toContain("You spend 0.0881");
    expect(t).toContain("Your seat $6.36");
    expect(t).toContain("One approval: the swap and the seat go together. If either fails, neither happens.");
    expect(t).toContain("Swap SOL and take seat");
  });

  it("asks two of the opener: the swap, then the seat", () => {
    const t = text(render(SEAT_STATES.quote as SheetState, "seat-open"));
    expect(t).toContain(
      "Two approvals: first the swap, then the seat. If the seat fails after the swap, the USDC stays in your wallet.",
    );
  });

  it("shows price and verdict but never promises an unavailable payment", () => {
    const html = render(SEAT_STATES.quote as SheetState, "seat", false);
    const t = text(html);
    expect(t).toContain("You spend 0.0881");
    expect(t).toContain("Pay for this seat in USDC.");
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*>[^<]*(<[^>]+>)*\s*Unavailable/);
    expect(t).not.toContain("Swap SOL and take seat");
  });
});
it("keeps network names out of unavailable payment choices", () => {
  const words = text(render(STATES.list as SheetState, "pack", true, false));
  expect(words).not.toMatch(/mainnet|devnet/i);
  expect(words).toContain("Pay for this Pack in USDC.");
});

it("gives the no-funds sheet a single Close button and neutral text", () => {
  const html = render(STATES["no-funds"]);
  expect(text(html)).toContain("This wallet has no USDC or BRS");
  expect(html.match(/<button /g)).toHaveLength(1);
  expect(html).not.toMatch(/Try again|role="alert"|class="error"|Pay with a token you hold/);
});
