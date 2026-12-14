// @vitest-environment happy-dom
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { OwnedScreen } from "../src/components/OwnedScreen";
import { borrowInfo, buybackInfo, shareFigures } from "../src/lib/buybackShare";
import type { Reveal } from "../src/lib/flow";
import { categoryOf, type Pack } from "../src/lib/packs";
import { withData } from "./helpers/dataRoot";

describe("the Buyback Price explanation", () => {
  it("says what a sale pays and its share of the insured value in one sentence", () => {
    expect(buybackInfo({ buyback: 13_000_000n, insured: 16.25 })).toBe(
      "A sale pays $13, 80% of the Card's insured value of $16.25.",
    );
  });

  it("names the pack's own share in a few words when it differs, and nothing else", () => {
    expect(buybackInfo({ buyback: 47_000_000n, insured: 46.52, packPct: 100 })).toBe(
      "A sale pays $47, 101% of the Card's insured value of $46.52. The pack states 100%.",
    );
    expect(buybackInfo({ buyback: 22_000_000n, insured: 22.37, packPct: 98 })).toBe(
      "A sale pays $22, 98% of the Card's insured value of $22.37.",
    );
  });

  it("says the shortfall in plain words when the offer is below the pack's listed share", () => {
    expect(buybackInfo({ buyback: 48_360_000n, insured: 125, packPct: 100 })).toBe(
      "This Pack lists a buyback of 100% of insured value. This Card's offer is $48.36, 39% of its $125 insured value.",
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
      info: "A sale pays $29.75, 85% of the Card's insured value of $35.",
    },
    {
      rate: "different",
      buyback: 16_000_000n,
      insured: 15.82,
      insuredFigure: "$15.82",
      price: "$16.00",
      packPct: 100,
      info: "A sale pays $16, 101% of the Card's insured value of $15.82. The pack states 100%.",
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
      const html = renderToStaticMarkup(
        withData(
          <OwnedScreen
            reveal={reveal}
            pack={pack}
            canAct
            lending={{ borrow: true, ripAgain: true }}
            onSell={() => {}}
          />,
        ),
      );
      const screen = new DOMParser().parseFromString(html, "text/html");
      const button = screen.querySelector('[aria-label="More about the Buyback Price"]');
      const panel = screen.getElementById(button?.getAttribute("aria-controls") ?? "");
      expect(panel?.hidden).toBe(true);
      expect(panel?.textContent).toBe(info);
      panel?.remove();

      expect(button?.closest(".owned-sale-head")?.textContent).toBe("Buyback Price");
      expect(screen.querySelector(".sale-row-label")?.textContent).toBe(`Sell for ${price}`);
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

describe("the Borrow up to explanation", () => {
  it("names the share read from the limits", () => {
    expect(borrowInfo({ maxDrawBps: 9000, maxLoan: 500_000_000n, binding: "card" })).toBe(
      "Kasor lends up to 90% of the Buyback Price.",
    );
    expect(borrowInfo({ maxDrawBps: 7500, maxLoan: 500_000_000n, binding: "card" })).toContain("75%");
  });
  it("names the Loan cap only when the cap binds", () => {
    expect(borrowInfo({ maxDrawBps: 9500, maxLoan: 500_000_000n, binding: "loan" })).toBe(
      "Kasor lends up to 95% of the Buyback Price. The Loan cap of $500 is what limits this Card.",
    );
  });
});

describe("the Card screen before its limits are read", () => {
  const reveal: Reveal = {
    packType: "onepiece_25",
    buyback: 20_000_000n,
    buybackEndsAt: undefined,
    card: {
      address: "So11111111111111111111111111111111111111112",
      name: "Shanks",
      imageUrl: "",
      insuredValue: 25,
      rarity: "Common",
    },
  };
  it("mounts the Borrow up to tile with a skeleton value and no info button", () => {
    const html = renderToStaticMarkup(
      withData(
        <OwnedScreen reveal={reveal} canAct lending={{ borrow: true, ripAgain: true }} onSell={() => {}} />,
      ),
    );
    const screen = new DOMParser().parseFromString(html, "text/html");
    const tile = [...screen.querySelectorAll(".stat-tile")].find((t) =>
      t.textContent?.startsWith("Borrow up to"),
    );
    expect(tile?.querySelector(".sk-value")).not.toBeNull();
    expect(screen.querySelector('[aria-label="More about where this pull sits"]')).toBeNull();
  });
});
