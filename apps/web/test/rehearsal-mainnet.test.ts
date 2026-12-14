import { expect, it, vi } from "vitest";
import { soldSale } from "@/lib/checkout/soldSale";
import { depositOf, rehearsedSwap } from "@/lib/checkout/swapMode";
import { journeyScreen } from "@/lib/checkout/tokenJourney";
import { saleOfRecord } from "@/lib/history";

vi.mock("@/lib/config", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/config")>()),
  NETWORK: "mainnet",
}));
it("a mainnet build never shows a rehearsed token even from a stale response or browser record", () => {
  const swap = { rehearsed: true as const, amount: "123", decimals: 2, mint: "m" };
  expect(rehearsedSwap("devnet", swap)).toBeUndefined();
  expect(depositOf({ rehearsedSwap: swap })).toBeUndefined();
  const journey = journeyScreen({
    holdsSecret: true,
    swapsLive: true,
    session: {
      id: "id",
      kind: "public",
      state: "sold",
      destination: "m",
      wallet: "w",
      packs: [],
      source: "direct",
      card: { address: "c", name: "c", imageUrl: null },
      sale: { signature: "s", amount: "10" },
      rehearsedSwap: swap,
    },
  });
  expect(journey.kind).toBe("swap");
  expect(
    soldSale({
      journey: {
        kind: "done",
        ending: "swapped",
        sale: 10n,
        saleSignature: "s",
        card: { address: "c", name: "c", imageUrl: null },
        swap: { rehearsed: true, amount: 123n, decimals: 2 },
      },
      chosen: "token",
    })?.got.kind,
  ).not.toBe("token");
  expect(
    saleOfRecord({
      card: "c",
      name: "c",
      at: 1,
      signature: "s",
      refund: "10",
      sale: { got: { kind: "token", ...swap } },
    })?.got.kind,
  ).not.toBe("token");
});
