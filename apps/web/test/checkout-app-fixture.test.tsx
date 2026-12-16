import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { CHECKOUT_FIXTURES } from "@/app/dev/checkout/fixtures";
import { CheckoutView } from "@/components/checkout/CheckoutView";

it("draws the swapping fixture from an approved token quote", () => {
  const fixture = CHECKOUT_FIXTURES["sold-deposit-swapping"];
  expect(fixture.state).toMatchObject({
    intent: "token",
    quoted: true,
    busy: "swapping",
    quote: { action: "swap", session: fixture.state?.session, quote: { inAmount: 31000000n } },
  });
  const sale = CHECKOUT_FIXTURES["sold-deposit"].screen;
  if (sale.kind !== "sold") throw Error("expected a sale");
  const render = (screen: typeof fixture.screen) =>
    renderToStaticMarkup(<CheckoutView app={fixture.app} network="mainnet" screen={screen} />);
  expect(render(fixture.screen)).toBe(
    render({
      ...sale,
      swap: { busy: "Approve the swap in your wallet." },
    }),
  );
});
