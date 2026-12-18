import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { redirect } from "next/navigation";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { parseRefCode } from "@/lib/referral";
import { fixtureStandsFor } from "../src/app/dev/devScreens";
import Page, { generateMetadata } from "../src/app/open/[mint]/page";
import { showsSiteChrome, tabOf } from "../src/lib/navigation";
import { parseRoute } from "../src/lib/routes";
import { walletDestination } from "../src/lib/walletLink";

const origin = "https://beta.kasor.app";
const mint = "EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm";
vi.mock("next/navigation", async (original) => ({
  ...(await original<object>()),
  redirect: vi.fn(() => {
    throw new Error("redirected");
  }),
}));
vi.mock("@/server/tokenPack/previewDeps", () => ({
  previewDeps: { market: async () => undefined, page: async () => undefined, packs: async () => [] },
}));
let requestHeaders: Headers;
vi.mock("next/headers", () => ({ headers: async () => requestHeaders }));
beforeEach(() => {
  vi.stubEnv("NEXT_PUBLIC_SITE_URL", undefined);
  requestHeaders = new Headers({ host: "beta.kasor.app", "user-agent": "iPhone" });
});
afterEach(() => {
  vi.unstubAllEnvs();
});

function page(query: Record<string, string | string[]> = {}, token = mint) {
  return Page({ params: Promise.resolve({ mint: token }), searchParams: Promise.resolve(query) });
}

const capable = {
  name: "Wallet",
  chains: ["solana:mainnet"],
  features: { "standard:connect": {}, "solana:signTransaction": {} },
} as const;
it.each([
  ["Android", { standard: [{ ...capable, chains: ["eip155:1"] }] }, "choose"],
  ["Android", { standard: [{ ...capable, features: {} }] }, "choose"],
  ["iPhone", {}, "choose"],
  ["Linux; Android 15; Mobile", {}, "choose"],
  ["Android", { standard: [{ ...capable, name: "Mobile Wallet Adapter" }] }, "choose"],
  ["iPhone", { phantom: {} }, "token"],
  ["Android", { solflare: {} }, "token"],
  ["Android", { standard: [capable] }, "token"],
  ["X11; Linux x86_64", {}, "token"],
  ["Macintosh", { phantom: {} }, "token"],
] as const)("routes %s with injection %j", (ua, wallets, result) => {
  expect(walletDestination(ua, wallets)).toBe(result);
});

it.each([
  ["X11; Linux x86_64", "redirect"],
  ["iPhone", "choices"],
  [null, "choices"],
] as const)("server handles user-agent %s with %s", async (ua, result) => {
  if (ua === null) requestHeaders.delete("user-agent");
  else requestHeaders.set("user-agent", ua);
  const response = page({ pack: "yu07w_vortex_25", entrance: "telegram", source: "button", ref: "a+b" });
  if (result === "redirect") {
    await expect(response).rejects.toThrow("redirected");
    expect(redirect).toHaveBeenCalledWith(
      `/tokens/${mint}?pack=yu07w_vortex_25&entrance=telegram&details=1&ref=a%2Bb`,
    );
  } else {
    expect(renderToStaticMarkup(await response).match(/<a /g)).toHaveLength(3);
  }
});

it.each(["Tele gram", "button", "page", "twitter", "a".repeat(40)])(
  "drops invalid entrance %s and ignores source",
  async (entrance) => {
    const html = renderToStaticMarkup(
      await page({ pack: "yu07w_vortex_25", entrance, source: "button", ref: "ana_25" }),
    );
    expect(html).toContain(`href="/tokens/${mint}?pack=yu07w_vortex_25&amp;details=1&amp;ref=ana_25"`);
  },
);
it.each(["share", "telegram", "discord"])(
  "keeps %s and a valid referral without choosing a Pack",
  async (entrance) => {
    const ref = "ana_25";
    expect(parseRefCode(ref)).toBe(ref);
    const html = renderToStaticMarkup(await page({ entrance, ref }));
    expect(html).toContain(`href="/tokens/${mint}?entrance=${entrance}&amp;ref=${ref}"`);
  },
);
it.each(["host", "x-forwarded-host"])("rejects a forged %s", async (header) => {
  requestHeaders.set(header, "kasor.app.example.org");
  const html = renderToStaticMarkup(await page());
  expect(html).not.toContain("example.org");
  expect(html).toContain("browse/https%3A%2F%2Fkasor.app%2Ftokens");
});

it.each([
  ["beta.kasor.app", undefined, "https://beta.kasor.app"],
  ["kasor.app", undefined, "https://kasor.app"],
  ["www.kasor.app", undefined, "https://www.kasor.app"],
  ["devnet.kasor.app", undefined, "https://devnet.kasor.app"],
  [undefined, undefined, "https://kasor.app"],
  ["beta.kasor.app", "https://kasor.app", "https://kasor.app"],
] as const)("uses host %s with site URL %s to link to %s", async (host, configured, expected) => {
  if (host) requestHeaders.set("host", host);
  else requestHeaders.delete("host");
  vi.stubEnv("NEXT_PUBLIC_SITE_URL", configured);
  const html = renderToStaticMarkup(await page());
  const browse = `${encodeURIComponent(`${expected}/tokens/${mint}`)}?ref=${encodeURIComponent(expected)}`;
  expect(html).toContain(`https://phantom.com/ul/browse/${browse}"`);
  expect(html).toContain(`https://solflare.com/ul/v1/browse/${browse}"`);
});

it("renders all three tappable links without JavaScript and keeps referral and origin separate", async () => {
  const html = renderToStaticMarkup(
    await page({
      pack: "yu07w_vortex_25",
      entrance: "telegram",
      source: "button",
      ref: "a+b&c",
      other: "omit",
    }),
  );
  const path = `/tokens/${mint}?pack=yu07w_vortex_25&entrance=telegram&details=1&ref=a%2Bb%26c`;
  const browse = `${encodeURIComponent(origin + path)}?ref=${encodeURIComponent(origin)}`;
  expect(
    [...html.replace(/<svg[\s\S]*?<\/svg>/g, "").matchAll(/<a [^>]*href="([^"]+)"[^>]*>([^<]+)<\/a>/g)].map(
      (m) => [m[1]?.replaceAll("&amp;", "&"), m[2]],
    ),
  ).toEqual([
    [`https://phantom.com/ul/browse/${browse}`, "Open in Phantom"],
    [`https://solflare.com/ul/v1/browse/${browse}`, "Open in Solflare"],
    [path, "Continue in browser"],
  ]);
});
it("drops source, ambiguous entrances and checkout parameters", async () => {
  expect(
    renderToStaticMarkup(
      await page({ source: "button", entrance: ["share", "telegram"], session: "a".repeat(32) }),
    ),
  ).toContain(`href="/tokens/${mint}"`);
});
it("refuses invalid or conflicting mints", async () => {
  await expect(page({}, "111")).rejects.toThrow("404");
  await expect(page({ token: mint })).rejects.toThrow("404");
  await expect(page({ network: "other" })).rejects.toThrow("404");
});
it("leaves the full-screen step out of navigation and indexing", async () => {
  const path = `/open/${mint}`;
  expect(parseRoute(path)).toEqual({ name: "wallet-link", mint });
  expect(tabOf(path)).toBeUndefined();
  expect(showsSiteChrome(path)).toBe(false);
  expect(parseRoute(fixtureStandsFor("/dev/screens/wallet-link") ?? "").name).toBe("wallet-link");
  expect(
    (await generateMetadata({ params: Promise.resolve({ mint }), searchParams: Promise.resolve({}) })).robots,
  ).toMatchObject({
    index: false,
  });
  expect(readFileSync("src/app/sitemap.ts", "utf8")).not.toContain("/open/");
});
it("keeps the route's runtime graph limited to navigation, validation and rendering", () => {
  // The page's words read the token and the Packs on the server (CoinGecko and the catalogue): no wallet, no signing.
  const readsOnly = resolve("src/server/tokenPack/previewDeps.ts");
  const seen = new Set<string>([readsOnly]);
  function walk(file: string) {
    if (seen.has(file)) return;
    seen.add(file);
    expect(file).not.toMatch(
      /\/src\/(?:server\/checkout\/|lib\/(?:checkout(?:Run)?\/|txs\.|exits\.|tokenSwap\.|wallet\/(?:standard|mobile|demo|demoSign|dev)\.))/,
    );
    const source = readFileSync(file, "utf8").replace(/^import type .*$/gm, "");
    expect(source).not.toMatch(
      /\b(?:signTransaction|signAllTransactions|signMessage|sendTransaction|signAndSendTransaction)\s*\(/,
    );
    const imports = /(?:\bfrom\s*|\b(?:import|require)\s*\(?\s*)["'`]([^"'`]+)["'`]/g;
    for (const [, id] of source.matchAll(imports)) {
      if (!id) continue;
      if (!id.startsWith(".") && !id.startsWith("@/")) {
        expect(id).not.toMatch(/^@kasor\/(checkout|sdk)|wallet-adapter/);
        continue;
      }
      const base = id.startsWith("@/") ? resolve("src", id.slice(2)) : resolve(dirname(file), id);
      const next = [".ts", ".tsx", "/index.ts", "/index.tsx"].map((ext) => base + ext).find(existsSync);
      if (!next) throw Error(id);
      walk(next);
    }
  }
  walk(resolve("src/app/open/[mint]/page.tsx"));
});

it.each([
  ["development", "localhost:3111"],
  ["production", "kasor.app"],
])("limits localhost to development in %s", async (mode, expected) => {
  vi.stubEnv("NODE_ENV", mode);
  requestHeaders.set("host", "localhost:3111");
  expect(renderToStaticMarkup(await page())).toContain(
    encodeURIComponent(`https://${expected}/tokens/${mint}`),
  );
});
