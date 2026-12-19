import { afterEach, describe, expect, it, vi } from "vitest";
import { alertLine, failed, printed, runPath, Stopped } from "../scripts/purchase-check/report";
import { networkOf, openSite } from "../scripts/purchase-check/site";
import { WatchOnly } from "../scripts/purchase-check/watchWallet";
import { walletDeclined } from "../src/lib/rpcRetry";

const realFetch = globalThis.fetch;
const realEnv = { ...process.env };
afterEach(() => {
  globalThis.fetch = realFetch;
  process.env = { ...realEnv };
  vi.unstubAllGlobals();
});

describe("a purchase check's report", () => {
  it("ends a path at the step that stopped it, with the words the buyer would read", async () => {
    const report = await runPath("Pay with BRS", async (say) => {
      say("pass", "the Rip button", '"Rip · $25"');
      throw new Stopped("the sheet lists the token", "BRS · Can't pay · Ten wallets hold 99% of it.");
    });
    expect(report.steps).toEqual([
      { state: "pass", what: "the Rip button", words: '"Rip · $25"' },
      {
        state: "fail",
        what: "the sheet lists the token",
        words: "BRS · Can't pay · Ten wallets hold 99% of it.",
      },
    ]);
    expect(failed([report])).toHaveLength(1);
    expect(printed([report], 12.4)).toContain(
      "  FAIL  the sheet lists the token: BRS · Can't pay · Ten wallets hold 99% of it.",
    );
    expect(printed([report], 12.4)).toMatch(/^FAIL: 1 step failed in 12 s\. Nothing was signed or sent\.$/m);
  });

  it("reports a step that could not be run without failing the run", async () => {
    const report = await runPath("Sell a Card", async () => {
      throw new Stopped("a Card to sell", "None was found.", "skip");
    });
    expect(failed([report])).toEqual([]);
    expect(printed([report], 3)).toMatch(/^PASS: 1 path in 3 s, 1 step not run\./m);
  });

  it("counts a crash inside a path as that path's failure", async () => {
    const report = await runPath("Pay with USDC", async () => {
      throw new TypeError("fetch failed");
    });
    expect(report.steps).toEqual([{ state: "fail", what: "the check itself", words: "fetch failed" }]);
  });

  it("writes one alert line for the first failure, and none when every path passed", async () => {
    const good = await runPath("Pay with USDC", async (say) => say("pass", "the Pack payment", "$25"));
    const bad = await runPath("Pay with TWO", async () => {
      throw new Stopped("press 1", "Your balance or swap quote changed.");
    });
    expect(alertLine([good], "abc")).toBeUndefined();
    expect(JSON.parse(alertLine([good, bad, bad], "abc") as string)).toEqual({
      level: "error",
      msg: "purchase-check-failed",
      commit: "abc",
      path: "Pay with TWO",
      step: "press 1",
      words: "Your balance or swap quote changed.",
      failures: 2,
    });
  });
});

describe("the site a purchase check runs against", () => {
  const answer = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
    new Response(JSON.stringify(body), { status, headers });

  it("reads the network from the Worker's header, and from the purchase route on a dev server", async () => {
    globalThis.fetch = vi.fn(async () => answer({}, 200, { "x-kasor-network": "mainnet" }));
    expect(await networkOf("https://kasor.app")).toBe("mainnet");
    globalThis.fetch = vi.fn(async (url: string) =>
      url.endsWith("network=mainnet") ? answer({ code: "WRONG_NETWORK" }, 400) : answer({}),
    ) as never;
    expect(await networkOf("http://localhost:3111")).toBe("devnet");
  });

  it("does not guess the network of a server that refuses neither or both", async () => {
    globalThis.fetch = vi.fn(async () => answer({ code: "PAUSED" }, 503));
    await expect(networkOf("http://localhost:3111")).rejects.toThrow("Name it with --network");
    globalThis.fetch = vi.fn(async (url: string) =>
      url.includes("/api/purchases") ? answer({ code: "WRONG_NETWORK" }, 400) : answer({}),
    ) as never;
    await expect(networkOf("http://localhost:3111")).rejects.toThrow("Name it with --network");
  });

  it("says so when the site refuses this machine's country", async () => {
    globalThis.fetch = vi.fn(async () => answer({}, 451));
    await expect(networkOf("https://kasor.app")).rejects.toThrow("refuses this machine's country");
  });

  it("sends the page's own paths to the site and writes down every Pack it reserves", async () => {
    const asked: string[] = [];
    globalThis.fetch = vi.fn(async (url: string) => {
      asked.push(url);
      return url.endsWith("/api/cc/generatePack")
        ? answer({ transaction: "AA==", purchase: { id: "a".repeat(32) } })
        : answer({});
    }) as never;
    const site = openSite("http://localhost:3111", "devnet");
    await fetch("/api/cc/generatePack", { method: "POST" });
    await fetch("/api/packs");
    await fetch("https://lite-api.jup.ag/swap/v1/quote");
    expect(asked).toEqual([
      "http://localhost:3111/api/cc/generatePack",
      "http://localhost:3111/api/packs",
      "https://lite-api.jup.ag/swap/v1/quote",
    ]);
    expect(site.reserved()).toEqual(["a".repeat(32)]);
    expect(site.reserved()).toEqual([]);
    expect(site.traffic()).toEqual(["POST /api/cc/generatePack 200", "GET /api/packs 200"]);
    expect(process.env.NEXT_PUBLIC_NETWORK).toBe("devnet");
    expect(process.env.NEXT_PUBLIC_RPC_URL).toBe("http://localhost:3111/api/rpc");
  });
});

describe("the watch-only wallet", () => {
  it("declines the way a wallet does, so the page stops as it does for a buyer who says no", () => {
    expect(walletDeclined(new WatchOnly())).toBe(true);
  });
});
