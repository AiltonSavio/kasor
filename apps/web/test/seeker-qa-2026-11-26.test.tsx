import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { withData } from "./helpers/dataRoot";

vi.mock("../src/components/WalletContext", () => ({ useWallet: () => ({ wallet: undefined }) }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: () => {}, replace: () => {} }) }));

import { SaleConfirm } from "../src/components/SaleConfirm";
import { SoldView } from "../src/components/SoldView";
import type { CustodyQuote } from "../src/lib/cc";
import { formatExact, formatOwed, formatUsdc } from "../src/lib/money";
import { offerExpired, saleConfirmWords, saleOffer, singleFlight } from "../src/lib/sale";
import { saleProceeds, saleSplitText } from "../src/lib/saleSplit";

const text = (html: string) =>
  html
    .replace(/<[^>]+>/g, " ")
    .replace(/&#x27;/g, "'")
    .replace(/\s+/g, " ")
    .trim();

describe("2. giving up a Card asks first, with the sale's own figures", () => {
  const loan = { principal: 13_680_000n, fee: 136_800n };
  const quote = { price: "73000000", expiresAt: 1_795_800_600 } as CustodyQuote;
  const offer = saleOffer(loan, quote);

  it("works out the sale from Collector Crypt's Quote: $73, 13.8168 USDC to the Loan, 59.1832 USDC to the Player", () => {
    expect(offer.split).toEqual({ price: 73_000_000n, repaid: 13_816_800n, received: 59_183_200n });
    expect(offer.quote).toBe(quote);
  });

  it("shows sale price, Loan repayment and net proceeds in cents that add up, and the last button names the amount", () => {
    const w = saleConfirmWords(offer.split);
    expect(w.rows).toEqual([
      { label: "Sale price", value: "$73" },
      { label: "Loan repayment", value: "−$13.82" },
    ]);
    expect(w.received).toBe("$59.18");
    expect(w.yes).toBe("Sell and receive $59.18");
    expect(7300 - 1382).toBe(5918);
    expect(w.exact).toBe("Exactly 13.8168 USDC repays the Loan and 59.1832 USDC reaches your wallet.");
  });

  it("the figure shown never promises more than the transfer, and the debt is never understated", () => {
    expect(formatUsdc(59_183_200n)).toBe("$59.18");
    expect(formatOwed(13_816_800n)).toBe("$13.82");
    expect(formatOwed(13_810_000n)).toBe("$13.81");
    expect(formatExact(59_183_200n)).toBe("59.1832 USDC");
    expect(formatExact(73_000_000n)).toBe("73 USDC");
  });

  it("any sale's three lines add up to the cent, whatever fraction of a cent the fee has", () => {
    for (const owed of [13_816_800n, 5_050_000n, 10_100_001n, 21_249_999n, 80_000_000n]) {
      const t = saleSplitText(saleProceeds(73_000_000n, owed));
      const c = (s: string) => Math.round(Number(s.replace(/[$,]/g, "")) * 100);
      expect(c(t.price) - c(t.repaid)).toBe(c(t.received));
    }
  });

  it("a sale that only covers the Loan says nothing is left, and the button names no amount", () => {
    const w = saleConfirmWords(saleProceeds(10_000_000n, 13_816_800n));
    expect(w.received).toBe("$0");
    expect(w.yes).toBe("Sell the Card");
    expect(w.note).toContain("nothing is left for you");
  });

  it("the dialog shows the three figures and both ways out before anything is sent", () => {
    const html = renderToStaticMarkup(
      withData(
        <SaleConfirm
          ask={{ phase: "ready", offer }}
          selling={false}
          onConfirm={() => {}}
          onBack={() => {}}
        />,
      ),
    );
    const words = text(html);
    expect(words).toMatch(/Sale price \$73 Loan repayment −\$13\.82 You receive \$59\.18/);
    expect(html).toContain('dateTime="2026-11-27T17:30:00.000Z"');
    expect(words).toContain("Offer expires");
    expect(words).toContain("It cannot be undone.");
    const buttons = [...html.matchAll(/<button[^>]*>(.*?)<\/button>/g)].map((m) => text(m[1] ?? ""));
    expect(buttons).toContain("Sell and receive $59.18");
    expect(buttons).toContain("Back");
  });

  it("while the price is being asked for the last button cannot be pressed, and once sent it takes no second press", () => {
    const quoting = renderToStaticMarkup(
      withData(
        <SaleConfirm ask={{ phase: "quoting" }} selling={false} onConfirm={() => {}} onBack={() => {}} />,
      ),
    );
    expect(quoting).toMatch(/<button type="button" class="btn primary" disabled="">Sell the Card<\/button>/);
    const selling = renderToStaticMarkup(
      withData(
        <SaleConfirm ask={{ phase: "ready", offer }} selling onConfirm={() => {}} onBack={() => {}} />,
      ),
    );
    expect(selling).toMatch(
      /<button type="button" class="btn primary" disabled="" aria-busy="true"><span class="btn-busy"><svg class="btn-ring"[^>]*>.*<\/svg>Selling your Card<\/span>/,
    );
    expect(selling).toMatch(/<button type="button" class="btn secondary" disabled="">Back<\/button>/);
  });

  it("a double tap sends one sale; after it has ended the next press runs again", async () => {
    let finish: (() => void) | undefined;
    const settle = vi.fn(() => new Promise<void>((resolve) => (finish = resolve)));
    const once = singleFlight((run: () => Promise<void>) => run());
    const first = once(settle);
    const second = once(settle);
    expect(second).toBe(first);
    expect(settle).toHaveBeenCalledTimes(1);
    finish?.();
    await first;
    await once(async () => {
      settle();
    });
    expect(settle).toHaveBeenCalledTimes(2);
  });

  it("a failed sale frees the button for another try", async () => {
    const once = singleFlight((run: () => Promise<void>) => run());
    await expect(
      once(async () => {
        throw new Error("rejected");
      }),
    ).rejects.toThrow("rejected");
    const again = vi.fn(async () => {});
    await once(again);
    expect(again).toHaveBeenCalledTimes(1);
  });

  it("a Quote about to run out is not signed with", () => {
    expect(offerExpired(offer, 1_795_800_000)).toBe(false);
    expect(offerExpired(offer, 1_795_800_600 - 44)).toBe(true);
    expect(offerExpired(offer, 1_795_800_700)).toBe(true);
  });

  it("the receipt after the sale reconciles too, and gives the exact transfer to check on the explorer", () => {
    const words = text(
      renderToStaticMarkup(
        withData(<SoldView card="c" name="Slowbro" price={73_000_000n} received={59_183_200n} />),
      ),
    );
    expect(words).toMatch(/Sold for \$73 .*Loan repaid −\$13\.82 Paid to you \$59\.18/);
    expect(words).toContain("Paid to your wallet · 59.1832 USDC");
    expect(words).not.toContain("$13.81");
  });
});
