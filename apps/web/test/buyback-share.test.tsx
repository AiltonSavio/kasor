// @vitest-environment happy-dom
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { OwnedScreen } from "../src/components/OwnedScreen";
import { buybackInfo, shareFigures } from "../src/lib/buybackShare";
import type { Reveal } from "../src/lib/flow";
import { categoryOf, type Pack } from "../src/lib/packs";

describe("the Buyback Price explanation", () => {
  // The Seeker showed these as two $22 figures. The info box needs the exact insured value.
  it("explains a 98% buyback when both amounts round to the same dollar", () => {
    expect(buybackInfo({ buyback: 22_000_000n, insured: 22.37, packPct: 100 })).toContain(
      "$22 ÷ $22.37 = 98%",
    );
  });

  it("uses cents in the arithmetic when the Pack rate is unknown", () => {
    expect(buybackInfo({ buyback: 13_000_000n, insured: 16.25 })).toBe(
      "Collector Crypt buys this Card back for 80% of its insured value ($13 ÷ $16.25 = 80%).",
    );
  });

  it("omits the explanation when there is no insured value", () => {
    expect(buybackInfo({ buyback: 13_000_000n, insured: undefined })).toBeUndefined();
    expect(buybackInfo({ buyback: 13_000_000n, insured: 0 })).toBeUndefined();
  });
});

describe("the Card screen's Buyback Price tile", () => {
  it.each([
    {
      rate: "matching",
      buyback: 29_750_000n,
      insured: 35,
      insuredFigure: "$35.00",
      price: "$29.75",
      packPct: 85,
      info: "Collector Crypt buys this Card back for 85% of its insured value ($29.75 ÷ $35 = 85%).",
    },
    {
      rate: "different",
      buyback: 16_000_000n,
      insured: 15.82,
      insuredFigure: "$15.82",
      price: "$16.00",
      packPct: 100,
      info: "Collector Crypt's price for this Card is $16, which is 101% of its insured value ($16 ÷ $15.82 = 101%). The pack states 100%: Collector Crypt worked its price from a different value than the one its record shows now. The Buyback Price is what a sale pays.",
    },
  ])(
    "keeps the share in the info box for a $rate Pack rate",
    ({ buyback, insured, insuredFigure, price, packPct, info }) => {
      const reveal: Reveal = {
        packType: "onepiece_25",
        buyback,
        buybackEndsAt: undefined,
        card: {
          address: "So11111111111111111111111111111111111111112",
          name: "Shanks",
          imageUrl: "",
          insuredValue: insured,
          rarity: "Common",
        },
      };
      const pack: Pack = {
        code: reveal.packType,
        name: "One Piece",
        category: categoryOf(reveal.packType),
        price: 25,
        tiers: [],
        isPublic: true,
        buybackPct: packPct,
      };
      const html = renderToStaticMarkup(<OwnedScreen reveal={reveal} pack={pack} canAct onSell={() => {}} />);
      const screen = new DOMParser().parseFromString(html, "text/html");
      const button = screen.querySelector('[aria-label="More about the Buyback Price"]');
      const panel = screen.getElementById(button?.getAttribute("aria-controls") ?? "");
      expect(panel?.hidden).toBe(true);
      expect(panel?.textContent).toBe(info);
      panel?.remove();

      expect(button?.closest(".stat-tile")?.textContent).toBe(`Buyback Price${price}`);
      expect(screen.body.textContent).toContain(`Insured value${insuredFigure}`);
    },
  );
});

describe("the Card's value figures", () => {
  it("shows insured value and Buyback Price with cents when both values are known", () => {
    expect(shareFigures({ buyback: 16_000_000n, insured: 15.82 })).toEqual({
      insured: "$15.82",
      buyback: "$16.00",
    });
    expect(shareFigures({ buyback: 12_940_000n, insured: 13.2 })).toEqual({
      insured: "$13.20",
      buyback: "$12.94",
    });
    expect(shareFigures({ buyback: 1_234_560_000n, insured: 1234.56 })).toEqual({
      insured: "$1,234.56",
      buyback: "$1,234.56",
    });
  });
  it("keeps the short forms when there is no insured value to be a share of", () => {
    expect(shareFigures({ buyback: 16_000_000n, insured: undefined })).toEqual({
      insured: undefined,
      buyback: "$16",
    });
  });
});
