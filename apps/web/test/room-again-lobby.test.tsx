import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { generateKeyPairSigner } from "@solana/kit";
import { Window } from "happy-dom";
import { act, useSyncExternalStore } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { GET as report } from "@/app/api/internal/rooms/route";
import { battleFixture } from "@/app/dev/games/battleFixture";
import { gamesAnswer } from "@/app/dev/screens/[name]/fixtureReads";
import { Games } from "@/components/tokens/Games";
import { RoomLobby } from "@/components/tokens/RoomLobby";
import { RoomResult } from "@/components/tokens/RoomResult";
import { roomRead } from "@/lib/data/rooms";
import type { Measures } from "@/lib/games/measures";
import { againPath, gamesPath, resultPath, roomPath } from "@/lib/routes";
import { boardStore } from "@/server/board";
import home from "./fixtures/home/packs.json";
import { bonk, room as evidence, wif } from "./helpers/board";
import { createRoot } from "./helpers/dataRoot";
import { answerRooms, playedOn } from "./helpers/roomPayments";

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
const gate = vi.hoisted(() => ({ battles: false }));
vi.mock("@/server/rooms/gate", async (original) => ({
  ...(await original<typeof import("@/server/rooms/gate")>()),
  get PACK_BATTLES_OPEN() {
    return gate.battles;
  },
}));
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
    signTransaction: async (bytes: Uint8Array) => bytes,
  };
}
beforeEach(() => {
  rise = 0;
  gate.battles = false;
  playedOn.clear();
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
  for (const key of ["matchMedia", "requestAnimationFrame", "cancelAnimationFrame"] as const)
    vi.stubGlobal(key, browser[key].bind(browser));
  vi.stubGlobal("navigator", {
    webdriver: false,
    share: async ({ url }: { url: string }) => void shared.push(url),
  });
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubEnv("ROOMS_DB_FILE", join(dir, "rooms.sqlite"));
  vi.stubEnv("FUNDED_ROOMS_DB_FILE", join(dir, "funded.sqlite"));
  vi.stubEnv("BOARD_DB_FILE", join(dir, "board.sqlite"));
  vi.stubEnv("CHECKOUT_RECORD_KEY", "k");
  vi.stubEnv("TOKEN_PACK_ORIGIN", location.origin);
  vi.stubGlobal("fetch", async (path: string, init?: RequestInit) => {
    if (path.startsWith("/api/rooms")) {
      const request = new Request(new URL(path, location.href), init);
      // Each test is a visitor of its own: the server limits how often one may read.
      request.headers.set("x-real-ip", dir);
      return answerRooms(request);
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
async function open(path: string, wallet: unknown, at: React.ReactNode, moved = false) {
  // Each address is opened afresh, as a new page is.
  await act(async () => root.render(null));
  context.wallet = wallet;
  history.replaceState(null, "", path);
  if (!moved) root.client.clear();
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
const toasted = () => document.body.querySelector(".toast:not(.leaving) .toast-words")?.textContent ?? "";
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
  await says("Join for 37.50");
  await lobby(path, ben);
  await says("Join for 37.50");
  await press("Join for 37.50");
  await says("Both Entries paid");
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
  await says("Both Entries paid");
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
  await says("Take my Entry back");
  await press("Take my Entry back");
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
  await says("Join for 37.50");
  expect((await measures()).real.invites).toMatchObject({ opened: 0, anonymous: 0 });
});
it("after a mixed rematch each Player's address keeps their own token", async () => {
  const [ana, wil] = await Promise.all([player(), player()]);
  await lobby(roomPath(bonk, code), ana);
  await says("Find a Player");
  await press("Find a Player");
  await says("Take my Entry back");
  await lobby(roomPath(wif, code), wil, wif);
  await says("Find a Player");
  await press("Find a Player");
  await says("Both Entries paid");
  const id = roomId();
  await finish(id, [bonk, wif]);
  await lobby(againPath(bonk, code, id), ana);
  await says("Play again");
  await press("Play again");
  await says("Share invite");
  await lobby(againPath(wif, code, id), wil, wif);
  await says("Play again");
  await press("Play again");
  await says("Both Entries paid");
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
  await says("Both Entries paid");
});
it("a rematch is shared by the address of the game before it, from the room's own address too", async () => {
  const { ana, id } = await played();
  const again = againPath(bonk, code, id);
  await lobby(again, ana);
  await says("Play again");
  await press("Play again");
  await says("Take my Entry back");
  const { room } = await (await fetch(`/api/rooms?again=${id}&wallet=${ana.address}`)).json();
  await lobby(roomPath(bonk, code, room.id), ana);
  await says("Share invite");
  await press("Share invite");
  expect(shared.at(-1)).toBe(`https://kasor.test${again}`);
});

const battles = () => host.querySelector('article[aria-label="Pack Battles"]') as HTMLElement;
it("the Games list offers a Battle only while the server takes them", async () => {
  await open(gamesPath(bonk, code), undefined, <Games mint={bonk} />);
  await vi.waitFor(() => expect(host.querySelector('a[href*="/games/room"]')).not.toBeNull());
  expect(battles().querySelector("a")).toBeNull();
  expect(battles().textContent).toContain("Not open yet");
  expect(battles().textContent).not.toContain("You can leave with zero Cards.");
  gate.battles = true;
  await open(gamesPath(bonk, code), undefined, <Games mint={bonk} />);
  await vi.waitFor(() => expect(battles().querySelector("a")).not.toBeNull());
  expect(battles().querySelector("a")?.getAttribute("href")).toBe(roomPath(bonk, code, undefined, "battle"));
  expect(battles().textContent).toContain("You can leave with zero Cards.");
});
it("Ana starts a Battle, Ben joins from her link, both see it end, and a reload ends at the same result", async () => {
  gate.battles = true;
  const [ana, ben] = await Promise.all([player(), player()]);
  await lobby(roomPath(bonk, code, undefined, "battle"), ana);
  await says("Invite a friend");
  expect(host.querySelector("h1")?.textContent).toBe("Pack Battle");
  expect(host.textContent).toContain("Entry 25 test USDC");
  await press("Invite a friend");
  await says("Share invite");
  await press("Share invite");
  const link = new URL(shared[0]);
  expect(link.searchParams.get("mode")).toBe("battle");
  localStorage.clear();
  await lobby(link.pathname + link.search + link.hash, ben);
  await says("Join for 25");
  expect(host.querySelector("h1")?.textContent).toBe("Pack Battle");
  await press("Join for 25");
  await vi.waitFor(() => expect(roomId()).toMatch(/^[a-f0-9]{64}$/));
  const id = roomId();
  const at = location.pathname + location.search;
  expect(at).toBe(roomPath(bonk, code, id, "battle"));
  await vi.waitFor(async () => {
    const read = await (await fetch(`/api/rooms?id=${id}&wallet=${ben.address}`)).json();
    expect(read.room.seats).toHaveLength(2);
    expect(read.room.terms.mode).toBe("battle");
  });
  const won = battleFixture("win")?.result.play;
  if (!won) throw new Error("win");
  playedOn.set(id, {
    stage: won.stage,
    packs: won.packs,
    battle: { winner: 1, values: ["18000000", "46000000"] },
  });
  await act(async () => void (await root.client.refetchQueries()));
  await says("Insured value");
  expect(host.textContent).not.toContain("You won");
  await lobby(at, ben);
  await says("You won");
  expect(host.textContent).not.toMatch(/Join for|Find a Player/);
  await lobby(at, ana);
  await says(/won both Cards/);
  expect(host.textContent).not.toMatch(/Join for|Find a Player/);
});
it("Players who chose different games for one Pack are not matched, and each finds their own again", async () => {
  gate.battles = true;
  const [ana, ben] = await Promise.all([player(), player()]);
  await lobby(roomPath(bonk, code), ana);
  await says("Find a Player");
  await press("Find a Player");
  await says("Take my Entry back");
  await lobby(roomPath(bonk, code, undefined, "battle"), ben);
  await says("Find a Player");
  await press("Find a Player");
  await says("Take my Entry back");
  expect(host.textContent).not.toContain("Both Entries paid");
  await lobby(roomPath(bonk, code, undefined, "battle"), ben);
  await says("Take my Entry back");
  await vi.waitFor(() => expect(location.search).toMatch(/&id=[a-f0-9]{64}&mode=battle$/));
  await lobby(roomPath(bonk, code), ben);
  await says("Find a Player");
});
it.each([["a visitor"], ["a Player"]])(
  "%s who goes from one game to the other on the same Pack sees the other's terms at once",
  async (who) => {
    gate.battles = true;
    const wallet = who === "a Player" ? await player() : undefined;
    const read = (mode: "room" | "battle") => roomRead(code, null, wallet?.address, null, mode).queryKey;
    expect(read("room")).not.toEqual(read("battle"));
    const at = <RoomLobby mint={bonk} />;
    await open(roomPath(bonk, code), wallet, at);
    await says("Entry 37.50 test USDC");
    await open(roomPath(bonk, code, undefined, "battle"), wallet, at, true);
    expect(host.textContent).not.toContain("37.50");
    await says("Entry 25 test USDC");
    // The browser's own Back changes the address without a new page.
    await act(async () => history.replaceState(null, "", roomPath(bonk, code)));
    await says("Entry 37.50 test USDC");
    expect(host.querySelector("h1")?.textContent).toBe("Mystery Pack Rooms");
  },
);
it("a Battle is played again as a Battle, and shared as one", async () => {
  gate.battles = true;
  const [ana, ben] = await Promise.all([player(), player()]);
  const battle = roomPath(bonk, code, undefined, "battle");
  for (const wallet of [ana, ben]) {
    await lobby(battle, wallet);
    await says("Find a Player");
    await press("Find a Player");
    await vi.waitFor(() => expect(roomId()).toMatch(/^[a-f0-9]{64}$/));
  }
  const id = roomId();
  await finish(id);
  const again = againPath(bonk, code, id, "battle");
  await lobby(again, ana);
  await says("Entry 25 test USDC");
  await press("Play again");
  await says("Share invite");
  await press("Share invite");
  expect(shared.at(-1)).toBe(`https://kasor.test${again}`);
  gate.battles = false;
  await lobby(again, ben);
  await says("Play again");
  await press("Play again");
  expect(toasted()).toContain("Paying is closed right now. Nothing was charged.");
});
it("a Battle that closed under the page charges nothing and says so, under its own name", async () => {
  gate.battles = true;
  const ana = await player();
  await lobby(roomPath(bonk, code, undefined, "battle"), ana);
  await says("Find a Player");
  gate.battles = false;
  await press("Find a Player");
  await says("Not open yet");
  expect(roomId()).toBe("");
  gate.battles = true;
  await press("Try again");
  await says("Find a Player");
  gate.battles = false;
  expect(host.querySelector("h1")?.textContent).toBe("Pack Battle");
});
it("a finished Battle's address and its rematch keep the Battle's name while they load", async () => {
  expect(resultPath("a", 1, "battle")).toBe("/games/results/a?seat=1&mode=battle");
  expect(againPath(bonk, code, "a", "battle")).toBe(`${roomPath(bonk, code, undefined, "battle")}&again=a`);
  await open(resultPath("a", 1, "battle"), undefined, <RoomResult id="a" seat={1} mode="battle" />);
  expect(host.querySelector("h1")?.textContent).toBe("Pack Battle");
});
it("a Pack that stops qualifying while the wallet is open never leaves the page empty", async () => {
  gate.battles = true;
  const ana = await player();
  await lobby(roomPath(bonk, code, undefined, "battle"), {
    ...ana,
    signTransaction: async (bytes: Uint8Array) => {
      rise = 4;
      return bytes;
    },
  });
  await says("Find a Player");
  await press("Find a Player");
  await vi.waitFor(() => expect(toasted()).toContain("Nothing was charged"));
  await says("This Pack is unavailable.");
  rise = 0;
  await press("Try again");
  await says("Find a Player");
});
it("a Player who paid into a Battle finds it again from Games after Battles close", async () => {
  gate.battles = true;
  const [ana, ben] = await Promise.all([player(), player()]);
  await lobby(roomPath(bonk, code, undefined, "battle"), ana);
  await says("Find a Player");
  await press("Find a Player");
  await says("Take my Entry back");
  gate.battles = false;
  const games = <Games mint={bonk} />;
  await open(gamesPath(bonk, code), ana, games);
  await vi.waitFor(() => expect(battles().querySelector("a")?.textContent).toBe("Open your Battle"));
  expect(battles().querySelector("a")?.getAttribute("href")).toBe(roomPath(bonk, code, undefined, "battle"));
  await open(gamesPath(bonk, code), ben, games);
  await vi.waitFor(() => expect(host.querySelector('a[href*="/games/room"]')).not.toBeNull());
  expect(battles().querySelector("a")).toBeNull();
});
