import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { Rows, SwapQuote, saleRows } from "@/components/tokens/CheckoutRows";
import { usdc } from "@/lib/money";

const quote = { inAmount: 31_000_000n, outAmount: 163_400_000_000n, minOut: 161_700_000_071n, impact: 0.004 };
const card = { address: "card", name: "Glimmer Otter PSA 9", imageUrl: null };

it("shows the swap's exact minimum, with the quoted network fee apart from what the trade returns", () => {
  const html = renderToStaticMarkup(
    <SwapQuote
      quote={{ ...quote, feeLamports: 12_500, validForSecs: 60 }}
      token={{ symbol: "BONK" }}
      decimals={5}
    />,
  );
  expect(html).toContain("31.00 USDC");
  expect(html).toContain('1,634,000 <span class="token-icon-ticker">BONK</span>');
  expect(html).toContain('1,617,000.00071 <span class="token-icon-ticker">BONK</span>');
  expect(html).toContain("0.4%");
  expect(html).toContain('0.000013 <img class="token-icon" src="/assets/sol.svg" alt="SOL"/>');
  expect(html).toContain("Jupiter route fees");
  expect(html).toContain("about 60 s");
});

it("keeps every base unit of a USDC amount a swap proposes", () => {
  expect(usdc(18_700_001n)).toBe("18.700001 USDC");
});

it("lists the payment and the sale, each with its own Explorer link", () => {
  const paid = "5".repeat(88);
  const sold = "6".repeat(88);
  const html = renderToStaticMarkup(
    <Rows
      rows={saleRows({
        card,
        sale: 31_000_000n,
        saleSignature: sold,
        paid: { amount: 25_000_000n, signature: paid },
      })}
    />,
  );
  expect(html).toContain("Pack paid");
  expect(html).toContain("$25.00");
  expect(html).toContain("Card sold");
  expect(html).toContain("31.00 USDC");
  expect(html).toContain(`explorer.solana.com/tx/${paid}`);
  expect(html).toContain(`explorer.solana.com/tx/${sold}`);
});

it("keeps a row's place, with no link, while its payment names no transaction yet", () => {
  const html = renderToStaticMarkup(
    <Rows
      rows={saleRows({
        card,
        sale: 31_000_000n,
        saleSignature: "7".repeat(88),
        paid: { amount: 25_000_000n, signature: null },
      })}
    />,
  );
  expect(html.match(/explorer\.solana\.com/g)).toHaveLength(1);
  expect(html).toContain('<span class="tc-view"></span>');
});
it("rounds the sale row and preserves the full precision of a proposed swap", () => {
  expect(saleRows({ card, saleSignature: "sig", sale: 11747000n })[0]?.value).toBe("11.75 USDC");
  expect(usdc(11747000n)).toBe("11.747 USDC");
});
