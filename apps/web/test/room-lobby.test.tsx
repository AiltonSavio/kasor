import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { generateKeyPairSigner } from "@solana/kit";
import { Window } from "happy-dom";
import { act } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import { roomFixture } from "@/app/dev/games/roomFixture";
import { checkoutBonk, gamesAnswer } from "@/app/dev/screens/[name]/fixtureReads";
import { Games } from "@/components/tokens/Games";
import { RoomLobby, RoomPanel } from "@/components/tokens/RoomLobby";
import { explorerAddressUrl } from "@/lib/explorer";
import { tabOf } from "@/lib/navigation";
import { parseRoute, roomPath } from "@/lib/routes";
import home from "./fixtures/home/packs.json";
import { createRoot, withData } from "./helpers/dataRoot";
import { answerRooms } from "./helpers/roomPayments";

vi.mock("@/components/SiteHeader", () => ({ SiteHeader: () => null }));
it.each([
  ["choosing", "Invite a friend", "Find a Player"],
  ["waiting-private", "Share invite", "Take my Entry back"],
  ["waiting-public", "24 min left", "Take my Entry back"],
  ["invited", "Entry 37.50 USDC", "Join for 37.50"],
  ["expired", "Room expired", "Start a new room"],
  ["cancelled", "Room cancelled", "Start a new room"],
  ["link-full", "Room full", "Start a new room"],
  ["terms-changed", "Terms changed", "Review current Packs"],
])("renders %s with two Pack faces and its next action", (state, label, action) => {
  const fixture = roomFixture(state);
  if (!fixture) throw new Error(state);
  const html = renderToStaticMarkup(withData(<RoomPanel {...fixture} />));
  expect(html.match(/class="pack-img pack-face"/g)).toHaveLength(2);
  for (const text of [label, action]) expect(html).toContain(text);
  for (const old of [
    "Two Players,",
    "fair random pick",
    "less than your entry",
    "No payment",
    "Playing for",
    "Seat 1",
    "Seat 2",
    "Choose how to play",
    "Paying for seats",
  ])
    expect(html).not.toContain(old);
  if (state === "choosing") {
    for (const text of [
      "Mystery Pack Rooms",
      "One Piece Calm Sea",
      "One Piece Trade Wind",
      "$25",
      "$50",
      "50% chance of either Pack",
      "BONK",
      "DezX…B263",
    ])
      expect(html).toContain(text);
  }
  if (state === "choosing" || state === "invited") expect(html).toContain("Entry 37.50 USDC");
  if (state !== "waiting-private") expect(html).not.toContain("Share invite");
  if (["expired", "cancelled", "link-full", "terms-changed"].includes(state)) {
    expect(html).toContain('data-because="screen"');
    expect(html).toContain(`<span>${label}</span>`);
  }
  if (state === "link-full") expect(html).not.toContain("for 37.50");
});
it("room navigation retains the Pack on the Tokens tab", () => {
  const path = roomPath("bonk", "a+b");
  expect(path).toBe("/tokens/bonk/games/room?pack=a%2Bb");
  expect(parseRoute(path.split("?")[0])).toEqual({ name: "room", mint: "bonk" });
  expect(tabOf(path.split("?")[0])).toBe("tokens");
});

const context = vi.hoisted(() => ({ wallet: undefined as unknown }));
vi.mock("@/components/WalletContext", () => ({ useWallet: () => context }));
vi.mock("next/navigation", async (original) => ({
  ...(await original<typeof import("next/navigation")>()),
  useSearchParams: () => new URLSearchParams(location.search),
}));
vi.mock("@/server/tokenPack/runtime", () => ({ tokenCoinGecko: () => ({}) }));
vi.mock("@/server/tokenPack/read", () => ({ readIdentity: async (mint: string) => ({ mint }) }));
let priceChange = 0;
vi.mock("@/server/packCatalogue", () => ({
  catalogueToSellFrom: async () => ({
    packs: home.packs.map((p) => ({ ...p, price: p.price + priceChange })),
    at: Date.now(),
  }),
}));
it.each([
  "pays, is joined and takes the Entry back",
  "opens the full mint and explorer from the seat before reserving",
  "shows a failed initial read in place",
  "toasts a refused payment",
  "toasts a refused return",
  "holds a toast when a cached room fails to refresh",
  "keeps the invite link when its poll sees the paid room before the payment answers",
  "drops a pending private response on wallet switch",
  "drops a pending private response on unmount",
])("signed Games lobby %s", async (scenario) => {
  let release = () => {};
  const delayed = new Promise<void>((resolve) => {
    release = resolve;
  });
  const browser = new Window({ url: "https://kasor.test" });
  vi.stubGlobal("self", browser);
  for (const key of [
    "window",
    "document",
    "history",
    "location",
    "MutationObserver",
    "HTMLElement",
    "HTMLAnchorElement",
    "Node",
    "Element",
    "getComputedStyle",
  ] as const)
    vi.stubGlobal(key, browser[key]);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const dir = mkdtempSync(join(tmpdir(), "room-lobby-"));
  vi.stubEnv("ROOMS_DB_FILE", join(dir, "rooms.sqlite"));
  vi.stubEnv("FUNDED_ROOMS_DB_FILE", join(dir, "funded.sqlite"));
  vi.stubEnv("TOKEN_PACK_ORIGIN", location.origin);
  const mint = checkoutBonk.mint;
  const code = "eionepiece_25";
  const urls: string[] = [];
  let writes = 0;
  const toastWords = () =>
    document.body.querySelector(".toast:not(.leaving) .toast-words")?.textContent ?? "";
  const messages = vi.fn();
  let payments = 0;
  let reads = 0;
  async function wallet() {
    const signer = await generateKeyPairSigner();
    return {
      name: "Player",
      address: signer.address,
      signTransaction: async (bytes: Uint8Array) => {
        payments++;
        return bytes;
      },
      signMessage: messages,
    };
  }
  const ana = await wallet(),
    ben = await wallet();
  context.wallet = ana;
  const host = document.createElement("div");
  const root = createRoot(host);
  vi.stubGlobal("fetch", async (path: string, init?: RequestInit) => {
    urls.push(path);
    if (path.startsWith("/api/rooms")) {
      const request = new Request(new URL(path, location.href), init);
      if (init?.method !== "POST") {
        if (
          (scenario.includes("initial read") && path.includes("?pack=")) ||
          (scenario.includes("refresh") && path.includes("?id=") && reads++ > 0)
        )
          return new Response(null, { status: 503 });
        return answerRooms(request);
      }
      const body = JSON.parse(String(init.body));
      const refusal =
        scenario === "toasts a refused payment" ? "NotToken" : scenario.endsWith("return") && "EntryClosed";
      if (refusal && (refusal === "NotToken" || body.leave)) {
        writes++;
        return Response.json({ error: refusal });
      }
      const response = await answerRooms(request);
      if (body.signed) {
        writes++;
        if (/^(drops|keeps)/.test(scenario)) await delayed;
      }
      return response;
    }
    const result = gamesAnswer("automatic", undefined, path);
    if (!result || result === "pending") throw new Error(path);
    return Response.json(result.json, { status: result.status ?? 200 });
  });
  const show = async () => act(async () => root.render(<RoomLobby mint={mint} />));
  const until = async (ready: () => boolean) =>
    vi.waitFor(
      async () => {
        await act(async () => {
          await new Promise((resolve) => setTimeout(resolve, 0));
        });
        expect(ready(), host.textContent ?? "").toBe(true);
      },
      { timeout: 4000, interval: 10 },
    );
  const press = async (label: string) =>
    act(async () => {
      const button = Array.from(host.querySelectorAll("button")).find((el) =>
        el.textContent?.includes(label),
      );
      if (!button) throw new Error(host.textContent ?? label);
      const before = writes;
      button.click();
      await vi.waitFor(() => expect(writes).toBe(before + 1), { timeout: 4000, interval: 10 });
    });
  try {
    history.replaceState(null, "", `/tokens/${mint}/games?pack=${code}`);
    await act(async () => root.render(<Games mint={mint} />));
    await until(() => !!host.querySelector('a[href*="/games/room"]'));
    expect(host.querySelector('a[href*="/games/room"]')?.getAttribute("href")).toBe(roomPath(mint, code));
    history.replaceState(null, "", roomPath(mint, code));
    await show();
    if (scenario.includes("initial read")) {
      await until(
        () =>
          host.querySelector('.in-place[data-because="screen"]')?.textContent === "Could not load the room.",
      );
      expect(host.textContent).toContain("Try again");
      return;
    }
    await until(() => host.textContent?.includes("Invite a friend") ?? false);
    if (scenario.startsWith("opens the full mint")) {
      const mark = host.querySelector<HTMLButtonElement>('.room-near button[aria-haspopup="dialog"]');
      expect(mark?.querySelector(".tk-logo")).toBeTruthy();
      await act(async () => mark?.click());
      const detail = host.querySelector("dialog[open]");
      expect(detail?.textContent).toContain(mint);
      expect(detail?.querySelector("a")?.getAttribute("href")).toBe(explorerAddressUrl(mint, "mainnet"));
      await act(async () => detail?.querySelector<HTMLButtonElement>("button")?.click());
      expect(writes).toBe(0);
      return;
    }
    await press("Invite a friend");
    if (scenario.includes("refused payment")) {
      expect(toastWords()).toContain("This address is not a token mint.");
      expect(host.textContent).not.toContain("This address is not a token mint.");
      return;
    }
    if (scenario.startsWith("keeps")) {
      const polled = async () => {
        await act(async () => void (await root.client.refetchQueries({ type: "active" })));
        await until(() => location.search.includes("id="));
        await show();
        await until(() => host.textContent?.includes("Share invite") ?? false);
        expect(location.hash).toMatch(/^#invite=[a-f0-9]{32}$/);
        return location.hash;
      };
      const link = await polled();
      await act(async () => {
        release();
        await new Promise((resolve) => setTimeout(resolve, 0));
      });
      expect(location.hash).toBe(link);
      // Ana comes back to the game later, from a page that knows nothing of the link.
      await act(async () => root.render(null));
      history.replaceState(null, "", roomPath(mint, code));
      await show();
      expect(await polled()).toBe(link);
      // Another wallet on the same device is not handed Ana's link.
      context.wallet = ben;
      const [bare] = `${location.pathname}${location.search}`.split("#");
      history.replaceState(null, "", bare);
      await act(async () => root.render(null));
      await show();
      await until(() => host.textContent?.includes("Start a new room") ?? false);
      expect(host.textContent).not.toMatch(/Join for|Share invite/);
      expect(location.hash).toBe("");
      expect(urls.some((u) => u.includes(link.slice(8)))).toBe(false);
      return;
    }
    if (scenario.startsWith("drops")) {
      context.wallet = ben;
      if (scenario.endsWith("unmount")) await act(async () => root.render(null));
      else await show();
      await act(async () => {
        release();
        await new Promise((resolve) => setTimeout(resolve, 0));
      });
      expect(location.hash).toBe("");
      expect(location.search).not.toContain("id=");
      expect(
        root.client
          .getQueryCache()
          .getAll()
          .some(
            (q) =>
              q.queryKey.includes(ana.address) &&
              q.queryKey.includes("room") &&
              q.queryKey.some((k) => typeof k === "string" && k.length === 64),
          ),
      ).toBe(false);
      return;
    }
    await until(() => location.hash.startsWith("#invite="));
    expect(location.hash, host.textContent ?? "").toMatch(/^#invite=[a-f0-9]{32}$/);
    const secret = location.hash.slice(8);
    await show();
    expect(host.textContent).toContain("Share invite");
    if (scenario.includes("refused return")) {
      await press("Take my Entry back");
      expect(toastWords()).toContain("This room no longer takes that payment.");
      return;
    }
    if (scenario.includes("refresh")) {
      await until(() => toastWords().includes("Could not refresh the seats. Trying again…"));
      expect(host.textContent).toContain("Take my Entry back");
      return;
    }
    context.wallet = ben;
    await show();
    await until(() => host.textContent?.includes("Join for 37.50") ?? false);
    expect(host.textContent).not.toContain("Take my Entry back");
    await press("Join for 37.50");
    await until(() => host.textContent?.includes("Both Entries paid") ?? false);
    expect(host.querySelector(".room-near")?.textContent).toContain("You");
    // One signature each, and none that is not a payment.
    expect(payments).toBe(2);
    context.wallet = await wallet();
    history.replaceState(null, "", roomPath(mint, code));
    await show();
    await until(() => host.textContent?.includes("Find a Player for 37.50") ?? false);
    await press("Find a Player");
    await show();
    await until(() => host.textContent?.includes("Finding a Player") ?? false);
    priceChange = 1;
    history.replaceState(null, "", roomPath(mint, code));
    await show();
    await until(() => location.search.includes("id="));
    await press("Take my Entry back");
    await show();
    await until(() => host.textContent?.includes("This room did not start") ?? false);
    history.replaceState(null, "", roomPath(mint, code));
    await show();
    await until(() => host.textContent?.includes("Invite a friend for 38.50") ?? false);
    expect(location.search).not.toContain("id=");
    expect(urls.some((u) => u.includes(secret))).toBe(false);
    expect(messages).not.toHaveBeenCalled();
  } finally {
    await act(async () => root.unmount());
    priceChange = 0;
    await browser.happyDOM.close();
    rmSync(dir, { recursive: true, force: true });
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  }
});
it("gives the mint mark a 44px tap target", () => {
  expect(readFileSync("src/components/tokens/room.css", "utf8")).toMatch(
    /\.room-mark \{[^}]*min-width: 44px;[^}]*min-height: 44px;/,
  );
});
it("shows accessible minutes then seconds", () => {
  const fixture = roomFixture("waiting-public");
  const { play } = fixture?.result ?? {};
  if (!fixture?.fixedNow || !play) throw new Error("fixture");
  for (const [ms, label] of [
    [540000, "9 min"],
    [59000, "59 sec"],
  ] as const) {
    const result = { ...fixture.result, play: { ...play, cutoff: fixture.fixedNow + ms } };
    const html = renderToStaticMarkup(withData(<RoomPanel {...fixture} result={result} />));
    expect(html).toContain('role="status" aria-atomic="true"');
    expect(html).toContain(`${label} left`);
  }
});

it.each([
  ["waiting-public", ["orange", "orange"]],
  ["play-buying", ["orange", "wif"]],
  ["play-assigning", ["orange", "wif"]],
])("puts each Player's own token on a Pack of a Mystery Pack Room: %s", (state, logos) => {
  const fixture = roomFixture(state);
  if (!fixture) throw new Error(state);
  const html = renderToStaticMarkup(withData(<RoomPanel {...fixture} />));
  const packs = html.split('class="room-pouch"').slice(1);
  expect(packs.map((pack) => /token-logos(?:\/|%2F)(\w+)\.png/.exec(pack)?.[1])).toEqual(logos);
});
