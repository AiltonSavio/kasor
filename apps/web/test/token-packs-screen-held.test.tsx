// @vitest-environment happy-dom
import { act } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TokenPacksScreen } from "@/components/tokens/TokenScreens";
import { TokenReadError, tokenPacksRead } from "@/lib/data/tokenPacks";
import type { TokenPacksReport } from "@/lib/tokenPack/token";
import { createRoot } from "./helpers/dataRoot";

vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({ push: () => undefined, replace: () => undefined }),
  usePathname: () => "/tokens/x",
}));
vi.mock("@/components/SiteHeader", () => ({ SiteHeader: () => null }));
vi.mock("@/lib/data/packs", () => ({ usePackList: () => ({ packs: [] }) }));

// Ana has FROG's Packs on screen. She leaves the tab and comes back: the Packs are asked for again and that ask fails.
const FROG = "FRoG5kJpPq8pump111111111111111111111111111";
const report = (): TokenPacksReport => ({
  token: { network: "mainnet", mint: FROG, name: "Frog", symbol: "FROG", decimals: 6 },
  priceUsd: 0.001,
  checkedAt: Date.now(),
  swapsLive: false,
  packs: [
    {
      code: "pokemon_25",
      name: "Pokémon Meadow",
      franchise: { id: "pokemon", label: "Pokémon" },
      price: 25,
      eligibility: { state: "available", reason: "Every pull's sale can be swapped into FROG now." },
    },
  ],
  attribution: { text: "Powered by CoinGecko API", url: "https://www.coingecko.com/en/api" },
});

describe("FROG's Packs when asking for them again fails", () => {
  let host: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;
  beforeEach(() => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    vi.stubGlobal("fetch", () => new Promise(() => undefined));
    host = document.createElement("div");
    root = createRoot(host);
  });
  afterEach(() => {
    act(() => root.unmount());
    vi.unstubAllGlobals();
  });

  const refusedAfterAnswer = async (error: TokenReadError) => {
    root.client.setQueryData(tokenPacksRead(FROG).queryKey, report());
    root.client
      .getQueryCache()
      .find({ queryKey: tokenPacksRead(FROG).queryKey })
      ?.setState({ status: "error", error });
    await act(async () => root.render(<TokenPacksScreen mint={FROG} />));
  };

  it("stay drawn when the server could not answer", async () => {
    await refusedAfterAnswer(new TokenReadError(503, "PRICES_UNAVAILABLE", "Prices could not be read."));
    expect(host.textContent).toContain("Pokémon Meadow");
    expect(host.querySelector(".tk-problem-box")).toBeNull();
  });

  it("give way to the refusal when the token itself is refused", async () => {
    await refusedAfterAnswer(new TokenReadError(404, "UNKNOWN_TOKEN", "No token has this address."));
    expect(host.querySelector(".tk-problem-box")?.textContent).toContain("No token has this address.");
  });
});

describe("a refused token's Try again", () => {
  it("stays on screen and shows it is checking while the Packs are asked for again", async () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    vi.stubGlobal("fetch", () => new Promise(() => undefined));
    const host = document.createElement("div");
    const root = createRoot(host);
    try {
      await root.client.prefetchQuery({
        ...tokenPacksRead(FROG),
        queryFn: () =>
          Promise.reject(new TokenReadError(503, "PRICES_UNAVAILABLE", "Prices could not be read.")),
      });
      // The screen asks a refused read again as it opens; the answer has not come back.
      await act(async () => root.render(<TokenPacksScreen mint={FROG} />));
      expect(host.textContent).toContain("Prices could not be read.");
      const again = [...host.querySelectorAll("button")].find((b) => b.textContent?.includes("Try again"));
      expect(again?.getAttribute("aria-busy")).toBe("true");
    } finally {
      act(() => root.unmount());
      vi.unstubAllGlobals();
    }
  });
});
