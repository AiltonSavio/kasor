import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { generateKeyPairSigner, signBytes } from "@solana/kit";
import { Window } from "happy-dom";
import { act, useSyncExternalStore } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { GET as report } from "@/app/api/internal/rooms/route";
import { GET, POST } from "@/app/api/rooms/route";
import { gamesAnswer } from "@/app/dev/screens/[name]/fixtureReads";
import { Games } from "@/components/tokens/Games";
import { RoomLobby } from "@/components/tokens/RoomLobby";
import { RoomResult } from "@/components/tokens/RoomResult";
import type { Measures } from "@/lib/games/measures";
import { againPath, gamesPath, resultPath, roomPath } from "@/lib/routes";
import { boardStore } from "@/server/board";
import home from "./fixtures/home/packs.json";
import { bonk, room as evidence, wif } from "./helpers/board";
import { createRoot } from "./helpers/dataRoot";

const addressChanged = vi.hoisted(() => new Set<() => void>());
const context = vi.hoisted(() => ({ wallet: undefined as unknown, restoring: false, openConnect: () => {} }));
vi.mock("@/components/SiteHeader", () => ({ SiteHeader: () => null }));
vi.mock("@/components/WalletContext", () => ({ useWallet: () => context }));
vi.mock("next/navigation", async (original) => ({
  ...(await original<typeof import("next/navigation")>()),
  // Next renders again when the page changes its own address.
  useSearchParams: () => {
    const search = useSyncExternalStore(
      (changed) => {
        addressChanged.add(changed);
        return () => addressChanged.delete(changed);
      },
      () => location.search,
    );
    return new URLSearchParams(search);
  },
}));
vi.mock("@/server/tokenPack/runtime", () => ({ tokenCoinGecko: () => ({}) }));
vi.mock("@/server/tokenPack/read", () => ({ readIdentity: async (mint: string) => ({ mint }) }));
let rise = 0;
vi.mock("@/server/packCatalogue", () => ({
  catalogueToSellFrom: async () => ({
    packs: home.packs.map((p) => ({ ...p, price: p.price + rise })),
    at: Date.now(),
  }),
}));

const code = "eionepiece_25";
let dir: string, browser: Window, host: HTMLElement, root: ReturnType<typeof createRoot>;
const shared: string[] = [];
async function player() {
  const signer = await generateKeyPairSigner();
  return {
    name: "Player",
    address: signer.address,
    signMessage: (bytes: Uint8Array) => signBytes(signer.keyPair.privateKey, bytes),
  };
}
beforeEach(() => {
  rise = 0;
  shared.length = 0;
  dir = mkdtempSync(join(tmpdir(), "room-again-"));
  browser = new Window({ url: "https://kasor.test" });
  vi.stubGlobal("self", browser);
  for (const key of [
    "window",
    "document",
    "history",
    "location",
    "localStorage",
    "sessionStorage",
    "MutationObserver",
    "HTMLElement",
    "HTMLAnchorElement",
    "Node",
    "Element",
    "getComputedStyle",
  ] as const)
    vi.stubGlobal(key, browser[key]);
  const replace = browser.history.replaceState.bind(browser.history);
  browser.history.replaceState = (...to: Parameters<typeof replace>) => {
    replace(...to);
    for (const changed of [...addressChanged]) changed();
  };
  vi.stubGlobal("navigator", {
    webdriver: false,
    share: async ({ url }: { url: string }) => void shared.push(url),
  });
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubEnv("ROOMS_DB_FILE", join(dir, "rooms.sqlite"));
  vi.stubEnv("BOARD_DB_FILE", join(dir, "board.sqlite"));
  vi.stubEnv("CHECKOUT_RECORD_KEY", "k");
  vi.stubEnv("TOKEN_PACK_ORIGIN", location.origin);
  vi.stubGlobal("fetch", async (path: string, init?: RequestInit) => {
    if (path.startsWith("/api/rooms")) {
      const request = new Request(new URL(path, location.href), init);
      return init?.method === "POST" ? POST(request) : GET(request);
    }
    if (path.startsWith("/api/cards/")) return Response.json({ facts: [] });
    const answer = gamesAnswer("automatic", undefined, path);
    if (!answer || answer === "pending") return new Response(null, { status: 404 });
    return Response.json(answer.json, { status: answer.status ?? 200 });
  });
  host = document.createElement("div");
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  boardStore()?.close();
  await browser.happyDOM.close();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  rmSync(dir, { recursive: true, force: true });
});
const says = (words: string | RegExp) =>
  vi.waitFor(
    async () => {
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 0));
      });
      if (typeof words === "string") expect(host.textContent).toContain(words);
      else expect(host.textContent).toMatch(words);
    },
    { timeout: 4000, interval: 10 },
  );
async function open(path: string, wallet: unknown, at: React.ReactNode) {
  // Each address is opened afresh, as a new page is.
  await act(async () => root.render(null));
  context.wallet = wallet;
  history.replaceState(null, "", path);
  root.client.clear();
  await act(async () => root.render(at));
}
const lobby = (path: string, wallet: unknown, mint = bonk) => open(path, wallet, <RoomLobby mint={mint} />);
async function press(label: string) {
  const button = [...host.querySelectorAll("button")].find((el) => el.textContent?.includes(label));
  if (!button) throw new Error(`${label}: ${host.textContent}`);
  await act(async () => {
    button.click();
    await new Promise((resolve) => setTimeout(resolve, 20));
  });
}
const measures = async () => {
  const request = new Request("https://kasor.test/api/internal/rooms", {
    headers: { authorization: "Bearer k" },
  });
  return (await (await report(request)).json()) as { real: Measures; test: Measures };
};
async function finish(id: string, mints = [bonk, bonk]) {
  const cards = await Promise.all([generateKeyPairSigner(), generateKeyPairSigner()]);
  const game = { ...evidence(id), handoverMs: Date.now() };
  game.pulls.forEach((p, i) => {
    p.card = cards[i].address;
    p.seat = i ? 0 : 1;
    p.mint = mints[p.seat];
    p.symbol = p.mint === bonk ? "BONK" : "WIF";
  });
  boardStore()?.record(game);
}
const roomId = () => new URLSearchParams(location.search).get("id") ?? "";
/** Ana invites Ben for BONK and their room is finished. */
async function played() {
  const [ana, ben] = await Promise.all([player(), player()]);
  await lobby(roomPath(bonk, code), ana);
  await says("Invite a friend");
  await press("Invite a friend");
  await says("Share invite");
  await press("Share invite");
  const link = new URL(shared[0]);
  const path = link.pathname + link.search + link.hash;
  // Ben opens it in another browser.
  localStorage.clear();
  await lobby(path, undefined);
  await says("Reserve a seat");
  await lobby(path, ben);
  await says("Reserve a seat");
  await press("Reserve a seat");
  await says("Both seats taken");
  const id = roomId();
  await finish(id);
  return { ana, ben, id };
}

it("Ana goes from the result to a new room at today's price, and Ben joins it from the address she shares", async () => {
  const { ana, ben, id } = await played();
  await open(resultPath(id, 0), ana, <RoomResult id={id} seat={0} />);
  await says("You got");
  await press("Share");
  expect(shared[1]).toBe(`https://kasor.test${resultPath(id, 0)}`);
  const again = host.querySelector('a[href*="again="]')?.getAttribute("href");
  expect(again).toBe(againPath(bonk, code, id));
  rise = 4;
  await lobby(again ?? "", ana);
  await says("Last time 37.50");
  expect(host.textContent).toContain("Entry 41.50 test USDC");
  await press("Play again");
  await says("Share invite");
  expect(host.textContent).toContain("Not here yet");
  await press("Share invite");
  expect(shared[2]).toBe(`https://kasor.test${againPath(bonk, code, id)}`);
  await lobby(againPath(bonk, code, id), ben);
  await says("Play again");
  expect(host.textContent).not.toContain("Not here yet");
  await press("Play again");
  await says("Both seats taken");
  expect(roomId()).toMatch(/^[a-f0-9]{64}$/);
  expect(roomId()).not.toBe(id);
  await finish(roomId());
  expect((await measures()).real).toMatchObject({
    invites: { opened: 1, completed: 1, anonymous: 1 },
    paths: { private: { delivered: 1 }, again: { created: 1, filled: 1, delivered: 1 } },
    rematches: { rooms: 1 },
  });
});
it("leaving a rematch brings its offer back, and a friend can be invited instead", async () => {
  const { ana, id } = await played();
  await lobby(againPath(bonk, code, id), ana);
  await says("Play again");
  await press("Play again");
  await says("Leave");
  await press("Leave");
  await says("Play again");
  await press("Invite a friend");
  await says("Share invite");
  expect(location.hash).toMatch(/^#invite=[a-f0-9]{32}$/);
  expect(location.search).not.toContain("again=");
});
it("a stranger and a disconnected wallet are told who the rematch is for", async () => {
  const { id } = await played();
  await lobby(againPath(bonk, code, id), undefined);
  await says("Connect the wallet you played with.");
  await lobby(againPath(bonk, code, id), await player());
  await says("Only the two Players of this room can play it again.");
  await open(resultPath(id, 1), await player(), <RoomResult id={id} seat={1} />);
  await says(/ got/);
  expect(host.textContent).not.toMatch(/You got|Play again/);
});
it("a visit to Games is counted once per browser session, and a marked browser apart from it", async () => {
  const games = <Games mint={bonk} />;
  await open(gamesPath(bonk, code), undefined, games);
  await open(gamesPath(bonk, code), undefined, games);
  await vi.waitFor(async () => expect((await measures()).real.visits).toBe(1));
  sessionStorage.clear();
  await open(`${gamesPath(bonk, code)}&traffic=test`, undefined, games);
  await vi.waitFor(async () => expect((await measures()).test.visits).toBe(1));
  sessionStorage.clear();
  await open(gamesPath(bonk, code), undefined, games);
  await vi.waitFor(async () => expect((await measures()).test.visits).toBe(2));
  expect((await measures()).real.visits).toBe(1);
});
it("a host who opens their own link after disconnecting is not an invitation opened", async () => {
  const ana = await player();
  await lobby(roomPath(bonk, code), ana);
  await says("Invite a friend");
  await press("Invite a friend");
  await says("Share invite");
  await lobby(location.pathname + location.search + location.hash, undefined);
  await says("Reserve a seat");
  expect((await measures()).real.invites).toMatchObject({ opened: 0, anonymous: 0 });
});
it("after a mixed rematch each Player's address keeps their own token", async () => {
  const [ana, wil] = await Promise.all([player(), player()]);
  await lobby(roomPath(bonk, code), ana);
  await says("Find a Player");
  await press("Find a Player");
  await says("Leave");
  await lobby(roomPath(wif, code), wil, wif);
  await says("Find a Player");
  await press("Find a Player");
  await says("Both seats taken");
  const id = roomId();
  await finish(id, [bonk, wif]);
  await lobby(againPath(bonk, code, id), ana);
  await says("Play again");
  await press("Play again");
  await says("Share invite");
  await lobby(againPath(wif, code, id), wil, wif);
  await says("Play again");
  await press("Play again");
  await says("Both seats taken");
  expect(roomId()).not.toBe(id);
  expect(location.pathname).toContain(wif);
});
it("a price that changed under Ana still leads her to the rematch Ben opened", async () => {
  const { ana, ben, id } = await played();
  await lobby(againPath(bonk, code, id), ben);
  await says("Play again");
  rise = 4;
  await lobby(againPath(bonk, code, id), ben);
  await says("Entry 41.50 test USDC");
  await press("Play again");
  await says("Share invite");
  rise = 0;
  await lobby(againPath(bonk, code, id), ana);
  await says("Entry 37.50 test USDC");
  rise = 4;
  await press("Play again");
  await says("Terms changed");
  await press("Review current Packs");
  await says("Entry 41.50 test USDC");
  await press("Play again");
  await says("Both seats taken");
});
it("a rematch the other Player left can be shared again from its own address", async () => {
  const { ana, ben, id } = await played();
  const again = againPath(bonk, code, id);
  for (const one of [ana, ben]) {
    await lobby(again, one);
    await says("Play again");
    await press("Play again");
    await says("Leave");
  }
  await says("Both seats taken");
  const next = roomPath(bonk, code, roomId());
  await press("Leave");
  await says("Play again");
  await lobby(next, ana);
  await says("Share invite");
  await press("Share invite");
  expect(shared.at(-1)).toBe(`https://kasor.test${again}`);
});
