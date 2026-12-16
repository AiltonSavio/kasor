// @vitest-environment happy-dom
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import { CardCheckoutFixture } from "@/app/dev/screens/[name]/card-checkout-fixtures";
import { shortSwapNotice } from "@/components/tokens/ShortSwapNotice";
import * as words from "@/lib/checkoutRun/words";

const reveal = {
  card: { address: "otter", name: "Otter", imageUrl: undefined, rarity: undefined, insuredValue: undefined },
  buyback: 31000000n,
  buybackEndsAt: undefined,
  packType: "one",
};
it("renders the exact quote amount with the existing whole-token warning", () => {
  const markup = (pays: bigint) =>
    renderToStaticMarkup(
      shortSwapNotice({ pays, shown: 180000000000n, decimals: 5, token: { symbol: "BONK" } }),
    );
  expect(markup(163412345678n)).toEqual(markup(163412300000n));
});
it.each(["short", "quote"])("provides a live countdown and consistent amounts for the %s fixture", (kind) => {
  const read = vi.spyOn(words, "saleWords");
  const now = 1700000000000;
  const clock = vi.spyOn(Date, "now").mockReturnValue(now);
  try {
    CardCheckoutFixture({ name: `card-checkout-sold-${kind}`, reveal });
    const state = read.mock.calls[0][0];
    if (kind === "short") {
      expect(state.notice).toMatchObject({ pays: state.quote?.quote.outAmount, shown: 180000000000n });
      expect(state.approved).toBe(state.quote?.id);
      expect(state.pressed?.about.amount).toBe(180000000000n);
    }
    expect(state.seconds).toBe(58);
    expect(state.quote?.expires).toBe(now + 58000);
  } finally {
    read.mockRestore();
    clock.mockRestore();
  }
});
