import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { AnyTokenLine, type Purpose, TokenPaySheet } from "../src/components/TokenPaySheet";
import { PRICE_MOVED, type SheetState, SWAP_FAILED, SWAP_UNKNOWN } from "../src/lib/tokenPay";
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
    expect(t).toContain("XORA Can't pay 9,950 $40.00 It is frozen in your wallet");
    expect(t).not.toContain("Selling $12.40");
  });

  it("draws a token CoinGecko has no picture of by its first letter", () => {
    expect(render(STATES.list as SheetState)).toMatch(/<span class="tp-icon tp-mark"[^>]*>X<\/span>/);
  });

  it("says on the quote, before the first approval, that there are two", () => {
    expect(text(render(STATES.quote))).toContain("Two approvals: the swap, then the Pack.");
  });

  it("says one approval, and never two, when the swap and the Pack share one transaction", () => {
    const t = text(render({ ...STATES.quote, single: true } as SheetState));
    expect(t).toContain(
      "One approval, on trial in this browser: the swap and the Pack go together. If either fails, neither happens.",
    );
    expect(t).not.toContain("Two approvals");
    const approving = text(
      render({ ...STATES.quote, step: "swapping", phase: "approving", single: true } as SheetState),
    );
    expect(approving).toContain("Approve in your wallet: the swap and the Pack go together.");
    expect(approving).not.toContain("second approval");
  });

  // Ailton, 2026-12-18: "there's toooo much text in here". Fees, slippage and what follows Reveal are on Risks.
  // His pick, B: the USDC line shows only when the swap returns extra (an exact-in sale).
  it.each(["quote", "thin"])("says at most two short lines under the three rows: %s", (name) => {
    const html = render(STATES[name] as SheetState);
    const notes = [...html.matchAll(/<p class="muted confirm-note"[^>]*>(.*?)<\/p>/g)].map((m) =>
      text(m[1] ?? ""),
    );
    expect(notes).toEqual([
      "Two approvals: the swap, then the Pack.",
      ...(name === "thin"
        ? ["This sale moves its price 2.7%. Extra USDC from the swap stays in your wallet."]
        : []),
    ]);
    expect(text(html)).not.toMatch(/fee|slippage|Reveal|existing balance/i);
    expect(html).toContain(">Price data by CoinGecko</a>");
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
    expect(t).toContain("This sale moves its price 2.7%. Extra USDC from the swap stays in your wallet.");
  });

  it("while the wallet is asked, says the pack is the second approval and offers no way back", () => {
    const html = render(STATES.approving);
    expect(text(html)).toContain("Approve the swap in your wallet. The Pack is the second approval.");
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*>Pick another token/);
  });

  it("shows a quote that moved with its new amount and asks for one more press", () => {
    const t = text(render(STATES.moved as SheetState));
    expect(t).toContain("You spend 0.18 At most");
    expect(t).toContain(PRICE_MOVED);
    expect(t).toContain("Swap SOL and rip");
  });

  it("says what the swap needs when the wallet holds too little, and offers the same token again or another", () => {
    const html = render(STATES.short as SheetState);
    expect(text(html)).toContain("Not enough in the wallet: this swap needs 0.0459");
    expect(text(html)).toContain("Try again");
    const rows = html.match(/<(button|div) [^>]*class="tp-row[^"]*"/g) ?? [];
    expect(rows.map((r) => r.startsWith("<button"))).toEqual([false, true, false]);
  });

  it("never says a token can pay once its live quote refused it, and gives the reason in one line", () => {
    for (const name of ["refused", "short", "refused-only", "refused-no-usdc", "refused-covered"]) {
      const html = render(STATES[name] as SheetState);
      const state = STATES[name] as Extract<SheetState, { step: "list" }>;
      const refused = state.report.tokens.find((t) => t.mint === state.refused?.mint)?.symbol;
      expect(text(html), name).toMatch(new RegExp(`${refused} Can't pay now `));
      expect(text(html), name).not.toContain(`${refused} Can pay`);
      expect(html.match(/class="tp-reason"/g), name).toHaveLength(name.startsWith("refused-") ? 1 : 2);
    }
  });

  it("after a refusal, offers the other tokens that pay or the USDC still to add, and Try again beside Close", () => {
    const t = text(render(STATES.refused as SheetState));
    expect(t).toContain("Pick another token, or add $12.20 more USDC and press Rip.");
    expect(t).toContain("Try again");
    expect(t).toContain("Close");
  });

  it("on a token's own page, names USDC as the way to pay: the amount missing, or plainly that the wallet holds none", () => {
    expect(text(render(STATES["refused-only"] as SheetState))).toContain(
      "Pay in USDC instead: add $12.20 more USDC to this wallet, then press Rip.",
    );
    expect(text(render(STATES["refused-no-usdc"] as SheetState))).toContain(
      "This wallet holds no USDC. Add $25 USDC to it, then press Rip.",
    );
    expect(text(render(STATES["refused-covered"] as SheetState))).toContain(
      "The $30 USDC in this wallet pays for it: close this and pay in USDC.",
    );
  });

  it("says what is left to add for the Repay of a Loan and for a seat in their own words", () => {
    expect(text(render(STATES["refused-only"] as SheetState, "loan"))).toContain("then press Repay.");
    expect(text(render(STATES["refused-only"] as SheetState, "seat"))).toContain("then take your seat.");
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
