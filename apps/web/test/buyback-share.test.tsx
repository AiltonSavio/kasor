import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { OwnedScreen } from "../src/components/OwnedScreen";
import { buybackShare } from "../src/lib/buybackShare";
import type { Reveal } from "../src/lib/flow";
import type { Pack } from "../src/lib/packs";

const text = (html: string) =>
  html
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();

// Seeker run 2026-11-26: Shanks showed "Insured value $16" and "Buyback Price $13 · 100%"; Slowbro "$73" and "$73 · 100%".
describe("the Buyback Price's percentage names what it is a share of", () => {
  it("when the two agree: the share of the insured value shown beside it", () => {
    expect(buybackShare({ buyback: 73_000_000n, insured: 73, packPct: 100 })).toEqual({
      text: "100% of insured value",
      info: "Collector Crypt buys this Card back for 100% of its insured value ($73 ÷ $73 = 100%).",
    });
    expect(buybackShare({ buyback: 29_750_000n, insured: 35, packPct: 85 })?.text).toBe(
      "85% of insured value",
    );
  });

  it("when they differ: the real share, the arithmetic, the pack's stated rate, and which figure a sale pays", () => {
    const share = buybackShare({ buyback: 13_000_000n, insured: 16, packPct: 100 });
    expect(share?.text).toBe("81% of insured value");
    expect(share?.info).toContain("$13 ÷ $16 = 81%");
    expect(share?.info).toContain("The pack states 100%");
    expect(share?.info).toContain("The Buyback Price is what a sale pays.");
  });

  it("an insured value with cents is shown with them in the arithmetic", () => {
    expect(buybackShare({ buyback: 13_000_000n, insured: 16.25 })?.info).toContain("$13 ÷ $16.25 = 80%");
  });

  // Seeker run 2026-11-27: Don!! Card showed "Insured value $22" beside "Buyback Price $22 · 98% of insured value".
  it("when the tile beside it rounds the insured value to dollars, the share names the exact figure", () => {
    expect(buybackShare({ buyback: 22_000_000n, insured: 22.37, packPct: 100 })?.text).toBe(
      "98% of the $22.37 insured value",
    );
  });

  it("says nothing when there is no insured value to be a share of", () => {
    expect(buybackShare({ buyback: 13_000_000n, insured: undefined, packPct: 100 })).toBeUndefined();
    expect(buybackShare({ buyback: 13_000_000n, insured: 0, packPct: 100 })).toBeUndefined();
  });

  it("the Card's screen never shows a bare percentage", () => {
    const reveal: Reveal = {
      packType: "onepiece_25",
      buyback: 13_000_000n,
      buybackEndsAt: undefined,
      card: {
        address: "So11111111111111111111111111111111111111112",
        name: "Shanks",
        imageUrl: "",
        insuredValue: 16,
        rarity: "Common",
      },
    };
    const pack = { buybackPct: 100, tiers: [], price: 25 } as unknown as Pack;
    const words = text(
      renderToStaticMarkup(<OwnedScreen reveal={reveal} pack={pack} canAct onSell={() => {}} />),
    );
    expect(words).toContain("81% of insured value");
    expect(words).not.toMatch(/\$13 · 100%/);
  });
});
