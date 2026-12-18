// @vitest-environment happy-dom
import { act } from "react";
import { afterEach, expect, it, vi } from "vitest";
import { ATTRIBUTION } from "@/lib/coingeckoCredit";
import { type MyTokens, useMyTokens } from "@/lib/data/myTokens";
import { CLAIMED_TOKENS_API } from "@/lib/tokenPack/claimed";
import type { HeldToken } from "@/lib/tokenPack/held";
import { createRoot } from "./helpers/dataRoot";

const ANA = "6YydC5X7HdL6rSEZ4SXD8cj3qTHL2QNtR51mYXRoSXdA";
const BEN = "9xQeWvG816bUx9EPjHmaT23yvVM2ZWbrrpZb9PusVFin";
const held = (symbol: string, valueUsd?: number): HeldToken => ({
  chain: "Solana",
  mint: `${symbol}-mint`,
  name: symbol,
  symbol,
  liquidityUsd: 0,
  listed: false,
  ...(valueUsd === undefined
    ? { supported: false, reason: "No price on CoinGecko, so no Packs open on it yet." }
    : { supported: true, valueUsd, value: `$${valueUsd}` }),
});
const page = (symbol: string) => ({
  mint: `${symbol}-mint`,
  name: symbol,
  symbol,
  claimed: true,
  packs: 0,
  recentPacks: 0,
  volume: "0",
});
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

/** What each wallet's read answers, and the published pages; a wallet with no entry waits until `settle`. */
function server(wallets: Record<string, HeldToken[] | "down">, published: string[] | "down" = []) {
  const waiting = new Map<string, (response: Response) => void>();
  const asked: string[] = [];
  vi.stubGlobal("fetch", async (input: string | URL) => {
    const url = new URL(String(input), "http://kasor.test");
    asked.push(`${url.pathname}${url.search}`);
    if (url.pathname === CLAIMED_TOKENS_API)
      return published === "down"
        ? json({ error: "away" }, 503)
        : json({ tokens: published.map(page), attribution: ATTRIBUTION });
    const wallet = url.searchParams.get("wallet") ?? "";
    const answer = wallets[wallet];
    if (answer === "down") return json({ error: "down" }, 502);
    if (answer) return json({ wallet, tokens: answer, notRead: 0, attribution: ATTRIBUTION });
    return new Promise<Response>((resolve) => waiting.set(wallet, resolve));
  });
  return {
    asked,
    wallets,
    settle: (wallet: string, tokens: HeldToken[]) =>
      waiting.get(wallet)?.(json({ wallet, tokens, notRead: 0, attribution: ATTRIBUTION })),
  };
}

let seen: MyTokens | undefined;
function Probe({ wallet, restoring }: { wallet?: string; restoring?: boolean }) {
  seen = useMyTokens(wallet, restoring);
  return null;
}

function mount() {
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  seen = undefined;
  return {
    show: (wallet?: string, restoring?: boolean) =>
      act(async () => root.render(<Probe wallet={wallet} restoring={restoring} />)),
    seen: () => {
      if (!seen) throw new Error("not rendered");
      return seen;
    },
    symbols: () => (seen?.kind === "rows" ? seen.tokens.map((t) => t.symbol) : seen?.kind),
  };
}
const settled = () => act(async () => new Promise((resolve) => setTimeout(resolve, 0)));

afterEach(() => {
  vi.unstubAllGlobals();
  document.body.replaceChildren();
});

it("asks for a wallet to be connected, and reads nothing, while there is none", async () => {
  const net = server({});
  const screen = mount();
  await screen.show(undefined);
  expect(screen.seen().kind).toBe("connect");
  expect(net.asked.filter((url) => url.includes("verdicts"))).toEqual([]);
  await screen.show(undefined, true);
  expect(screen.seen().kind).toBe("reading");
});

it("lists Ana's tokens, her published one first, through the one wallet read", async () => {
  const net = server({ [ANA]: [held("JUP", 86), held("MCAT"), held("WIF", 1240), held("BRS", 412)] }, [
    "BRS",
  ]);
  const screen = mount();
  await screen.show(ANA);
  await settled();
  expect(screen.symbols()).toEqual(["BRS", "WIF", "JUP", "MCAT"]);
  const reads = net.asked.filter((url) => url.includes("verdicts"));
  expect(reads).toHaveLength(1);
  expect(reads[0]).toContain(`wallet=${ANA}`);
  expect(reads[0]).toContain("view=held");
});

it("still lists the tokens, by the dollars held, when the published pages can't be read", async () => {
  server({ [ANA]: [held("BRS", 412), held("WIF", 1240)] }, "down");
  const screen = mount();
  await screen.show(ANA);
  await settled();
  expect(screen.symbols()).toEqual(["WIF", "BRS"]);
});

it("gives an empty wallet no rows", async () => {
  server({ [ANA]: [] });
  const screen = mount();
  await screen.show(ANA);
  await settled();
  expect(screen.seen()).toMatchObject({ kind: "rows", tokens: [], more: 0 });
});

it("says a failed read failed, and reads again when asked", async () => {
  const net = server({ [ANA]: "down" });
  const screen = mount();
  await screen.show(ANA);
  await settled();
  const failed = screen.seen();
  if (failed.kind !== "failed") throw new Error(`expected a failure, saw ${failed.kind}`);
  net.wallets[ANA] = [held("WIF", 1240)];
  await act(async () => failed.retry());
  await settled();
  expect(screen.symbols()).toEqual(["WIF"]);
});

it("shows nothing of Ana's once the wallet is Ben's, then Ben's own tokens", async () => {
  const net = server({ [ANA]: [held("WIF", 1240)] });
  const screen = mount();
  await screen.show(ANA);
  await settled();
  expect(screen.symbols()).toEqual(["WIF"]);
  await screen.show(BEN);
  expect(screen.seen().kind).toBe("reading");
  await act(async () => net.settle(BEN, [held("JUP", 86)]));
  await settled();
  expect(screen.symbols()).toEqual(["JUP"]);
});
