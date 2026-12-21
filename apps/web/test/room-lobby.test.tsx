import { readFileSync } from "node:fs";
import { generateKeyPairSigner, signBytes } from "@solana/kit";
import { Window } from "happy-dom";
import { act } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import { GET, POST } from "@/app/api/rooms/route";
import { roomFixture } from "@/app/dev/games/roomFixture";
import { checkoutBonk, gamesAnswer } from "@/app/dev/screens/[name]/fixtureReads";
import { Games } from "@/components/tokens/Games";
import { RoomLobby, RoomPanel } from "@/components/tokens/RoomLobby";
import { explorerAddressUrl } from "@/lib/explorer";
import { tabOf } from "@/lib/navigation";
import { parseRoute, roomPath } from "@/lib/routes";
import home from "./fixtures/home/packs.json";
import { createRoot, withData } from "./helpers/dataRoot";

vi.mock("@/components/SiteHeader", () => ({ SiteHeader: () => null }));
it.each([
  ["choosing", "Invite a friend", "Find a Player"],
  ["waiting-private", "Share invite", "Leave"],
  ["waiting-public", "9 min left", "Leave"],
  ["reserved", "Both seats taken", "Paying opens soon"],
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
    "<summary",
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
  if (state.startsWith("waiting") || state === "choosing") expect(html).toContain("Entry 37.50 test USDC");
  else expect(html).not.toContain("test USDC");
  if (state !== "waiting-private") expect(html).not.toContain("Share invite");
  if (["expired", "cancelled", "link-full", "terms-changed"].includes(state)) {
    expect(html).toContain('data-because="screen"');
    expect(html).toContain(`<span>${label}</span>`);
  }
  if (state === "reserved") {
    expect(html).toContain("WIF");
    expect(html).toContain("BONK");
    expect(html).toContain("You");
    expect(html).not.toContain("<time");
    expect(html).toContain("Leave");
  }
  if (state === "link-full") expect(html).not.toContain("Leave");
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
  "joins and leaves",
  "opens the full mint and explorer from the seat before reserving",
  "shows a failed initial read in place",
  "toasts a refused reservation",
  "toasts a refused leave",
  "holds a toast when a cached room fails to refresh",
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
  vi.stubEnv("ROOMS_DB_FILE", ":memory:");
  vi.stubEnv("TOKEN_PACK_ORIGIN", location.origin);
  const mint = checkoutBonk.mint;
  const code = "eionepiece_25";
  const urls: string[] = [];
  let writes = 0;
  const toastWords = () =>
    document.body.querySelector(".toast:not(.leaving) .toast-words")?.textContent ?? "";
  const payments = vi.fn();
  async function wallet() {
    const signer = await generateKeyPairSigner();
    return {
      name: "Player",
      address: signer.address,
      signTransaction: payments,
      signMessage: (bytes: Uint8Array) => signBytes(signer.keyPair.privateKey, bytes),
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
          (scenario.includes("refresh") && path.includes("?id="))
        )
          return new Response(null, { status: 503 });
        return GET(request);
      }
      const body = JSON.parse(String(init.body));
      if (
        body.signature &&
        (scenario.includes("refused reservation") ||
          (scenario.includes("refused leave") && JSON.parse(body.payload).action === "leave-room"))
      ) {
        writes++;
        return Response.json({ error: scenario.includes("reservation") ? "NotToken" : "SeatChanged" });
      }
      const response = await POST(request);
      if (JSON.parse(String(init.body)).signature) {
        writes++;
        if (scenario.startsWith("drops")) await delayed;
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
    if (scenario.includes("refused reservation")) {
      expect(toastWords()).toContain("This address is not a token mint.");
      expect(host.textContent).not.toContain("This address is not a token mint.");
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
    if (scenario.includes("refused leave")) {
      await press("Leave");
      expect(toastWords()).toContain("The room changed. Check the seats and try again.");
      return;
    }
    if (scenario.includes("refresh")) {
      await until(() => toastWords().includes("Could not refresh the seats. Trying again…"));
      expect(host.textContent).toContain("Leave");
      return;
    }
    context.wallet = ben;
    await show();
    await until(() => host.textContent?.includes("Reserve a seat") ?? false);
    expect(host.textContent).not.toContain("Leave");
    await press("Reserve a seat");
    await until(() => host.textContent?.includes("Both seats taken") ?? false);
    expect(host.querySelector(".room-near")?.textContent).toContain("You");
    await press("Leave");
    await until(() => host.textContent?.includes("Reserve a seat") ?? false);
    history.replaceState(null, "", roomPath(mint, code));
    priceChange = 1;
    context.wallet = ana;
    await show();
    await until(() => location.search.includes("id="));
    await show();
    await until(() => host.textContent?.includes("Leave") ?? false);
    await until(() =>
      toastWords().includes(
        "Prices changed. Your seat still shows the original entry. You can leave and start a new room.",
      ),
    );
    await press("Leave");
    await until(() => host.textContent?.includes("Room cancelled") ?? false);
    history.replaceState(null, "", roomPath(mint, code));
    await show();
    await until(() => host.textContent?.includes("Invite a friend") ?? false);
    expect(location.search).not.toContain("id=");
    expect(urls.some((u) => u.includes(secret))).toBe(false);
    expect(payments).not.toHaveBeenCalled();
  } finally {
    await act(async () => root.unmount());
    priceChange = 0;
    await browser.happyDOM.close();
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  }
});
it("gives the mint mark a 44px tap target", () => {
  expect(readFileSync("src/components/tokens/room.css", "utf8")).toMatch(
    /\.room-mark \{[^}]*min-width: 44px;[^}]*min-height: 44px;/,
  );
});
it("shows accessible minutes then seconds and keeps Leave when prices changed", () => {
  const fixture = roomFixture("waiting-public");
  if (!fixture?.result.room) throw new Error("fixture");
  for (const [ms, label] of [
    [540000, "9 min"],
    [59000, "59 sec"],
  ] as const) {
    const html = renderToStaticMarkup(
      withData(
        <RoomPanel
          {...fixture}
          fixedNow={fixture.result.room.cutoff - ms}
          result={{ ...fixture.result, pricesChanged: true }}
        />,
      ),
    );
    expect(html).toContain('role="status" aria-atomic="true"');
    expect(html).toContain(`${label} left`);
    expect(html).not.toContain("Prices changed");
    expect(html).toContain("Leave");
  }
});
