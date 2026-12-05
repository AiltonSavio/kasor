// Its own file: it spends this module's whole card-page budget.
import { describe, expect, it } from "vitest";
import { ccLimiter, machineVerdict, PAGE_BUDGET, packPage } from "../src/server/packCards";

const winners = JSON.stringify({
  data: Array.from({ length: 50 }, (_, i) => ({
    nft: { id: `c${i}`, nft_standard: "core", content: { metadata: { name: "x" } } },
  })),
});

describe("a machine's verdict never waits on the card pages' budget (ticket 163)", () => {
  it("is read while the card pages' budget is spent", async () => {
    for (let i = 0; i < PAGE_BUDGET; i++) await ccLimiter.acquire(0);
    const fetchFn = (async () => new Response(winners)) as unknown as typeof fetch;
    expect(await packPage("m", undefined, { fetchFn })).toBeUndefined();
    const verdict = await Promise.race([
      machineVerdict({ code: "m", odds: {} }, { fetchFn, now: () => 1 }),
      new Promise<"waited">((resolve) => setTimeout(() => resolve("waited"), 500)),
    ]);
    expect(verdict).toEqual({ shown: true, share: 1, method: "pulls" });
  });
});
