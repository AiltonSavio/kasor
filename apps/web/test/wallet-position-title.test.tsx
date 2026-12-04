import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("../src/components/usePmPosition", () => ({
  usePmPosition: () => ({ read: undefined, busy: false, canClaim: false, claimWinnings: () => undefined }),
}));

describe("a wallet's position on the Predictions page (ticket 98)", () => {
  it("is named by its market's short title, as the list names it", { timeout: 60_000 }, async () => {
    const { HoldingCard } = await import("../src/components/PmWalletPositions");
    const known = renderToStaticMarkup(
      <HoldingCard
        position={{
          market: "HX9MWR5xyBMUtqaseKMS1Jssq8z886YZVe4hYtdZshNs",
          title: "QA 46 retry after Borrow?",
          side: "no",
          owner: "4swUjH2vW5yQxVv9bW6mY1bP6C3mQ1Ea2R7x8Z5TKWhR",
        }}
      />,
    );
    expect(known).toContain("Retry after borrowing?");
    expect(known).not.toContain("QA 46");
  });
});
