// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it } from "vitest";
import { TokenAmount, TokenIcon } from "@/components/TokenAmount";
import { tokenFigure } from "@/lib/tokenAmount";

// Ben sold a Card for TwoStrangers (TWO, 6 decimals): the screen says "9,256" and the token's round icon, not
// "9,256.162109 TWO". The exact figure stays on the sale's Explorer link.
describe("tokenFigure: how an amount of a token reads", () => {
  it.each([
    [9_256_162_109n, 6, "9,256"],
    [1_000_000_000n, 6, "1,000"],
    [163_400_000_000n, 5, "1,634,000"],
    [412_500_000n, 6, "412.5"],
    [999_999_999n, 6, "999.99"],
    [12_385_101n, 6, "12.38"],
    [31_000_000n, 6, "31"],
    [4_213_999n, 9, "0.004213"],
    [429_242_153n, 9, "0.429242"],
    [500_000n, 6, "0.5"],
    [0n, 6, "0"],
  ])(
    "%s base units at %s decimals read %s: whole from 1,000, 2 places under it, 6 under 1",
    (units, decimals, text) => {
      expect(tokenFigure(units, decimals)).toBe(text);
    },
  );

  it("never says zero for an amount too small for six places", () => {
    expect(tokenFigure(1n, 9)).toBe("<0.000001");
  });

  it("shows no more places than the token has", () => {
    expect(tokenFigure(12n, 1)).toBe("1.2");
    expect(tokenFigure(7n, 0)).toBe("7");
  });

  it.each([
    [2_550_754_431n, 6, "2,551"],
    [12_200_001n, 6, "12.21"],
    [170_568_341_001n, 12, "0.170569"],
    [1n, 9, "0.000001"],
    [999_999_999n, 6, "1,000"],
  ])(
    "the most a swap spends, %s base units at %s decimals, reads %s, never less",
    (units, decimals, text) => {
      expect(tokenFigure(units, decimals, "up")).toBe(text);
    },
  );

  it("keeps every base unit of an amount a wallet is asked to approve, above the largest safe integer too", () => {
    expect(tokenFigure(9_007_199_254_740_993n, 5, "exact")).toBe("90,071,992,547.40993");
    expect(tokenFigure(161_700_000_071n, 5, "exact")).toBe("1,617,000.00071");
    expect(tokenFigure(163_400_000_000n, 5, "exact")).toBe("1,634,000");
  });
});

const TWO = { symbol: "TWO", image: "https://coins.example/two.png" };

describe("TokenAmount: the figure, then the token's round icon", () => {
  it("draws the figure and the icon, the ticker only as the icon's accessible name", () => {
    const html = renderToStaticMarkup(<TokenAmount amount={9_256_162_109n} decimals={6} token={TWO} />);
    expect(html).toContain(
      '<span class="token-amount">9,256 <img class="token-icon" src="https://coins.example/two.png" alt="TWO"/></span>',
    );
  });

  it("writes the ticker where the token has no logo", () => {
    const html = renderToStaticMarkup(
      <TokenAmount amount={412_500_000n} decimals={6} token={{ symbol: "TWO" }} />,
    );
    expect(html).toBe('<span class="token-amount">412.5 <span class="token-icon-ticker">TWO</span></span>');
  });

  it("keeps every base unit when asked for the exact figure", () => {
    const html = renderToStaticMarkup(
      <TokenAmount amount={161_700_000_071n} decimals={5} token={{ symbol: "BONK" }} how="exact" />,
    );
    expect(html).toContain("1,617,000.00071 ");
  });

  describe("in a browser", () => {
    let host: HTMLElement | undefined;
    // happy-dom loads no picture: every logo reads as still loading unless a test says it failed.
    let loaded: "loading" | "broken" = "loading";
    Object.defineProperty(HTMLImageElement.prototype, "complete", { get: () => loaded === "broken" });
    afterEach(() => {
      host?.remove();
      loaded = "loading";
    });
    const mount = async (node: React.ReactNode) => {
      (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
      host = document.createElement("div");
      document.body.append(host);
      const root = createRoot(host);
      await act(async () => root.render(node));
      return { el: host, root };
    };

    it("falls back to the ticker when the logo cannot load", async () => {
      const { el } = await mount(<TokenIcon token={TWO} />);
      const img = el.querySelector("img");
      expect(img?.alt).toBe("TWO");
      await act(async () => {
        img?.dispatchEvent(new Event("error"));
      });
      expect(el.querySelector("img")).toBeNull();
      expect(el.textContent).toBe("TWO");
    });

    it("falls back when the logo had already failed before the page took over", async () => {
      loaded = "broken";
      const { el } = await mount(<TokenIcon token={TWO} />);
      expect(el.querySelector("img")).toBeNull();
      expect(el.textContent).toBe("TWO");
    });

    it("tries a new logo after the old one failed", async () => {
      const { el, root } = await mount(<TokenIcon token={TWO} />);
      await act(async () => {
        el.querySelector("img")?.dispatchEvent(new Event("error"));
      });
      expect(el.querySelector("img")).toBeNull();
      await act(async () =>
        root.render(<TokenIcon token={{ symbol: "TWO", image: "https://coins.example/two-new.png" }} />),
      );
      expect(el.querySelector("img")?.getAttribute("src")).toBe("https://coins.example/two-new.png");
    });
  });
});
