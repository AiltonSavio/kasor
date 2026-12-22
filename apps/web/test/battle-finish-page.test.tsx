import type { FundedRoom } from "@kasor/sdk";
import { type Address, generateKeyPairSigner } from "@solana/kit";
import { Window } from "happy-dom";
import { act } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { RoomLobby } from "@/components/tokens/RoomLobby";
import { type FinishDeps, FinishError } from "@/lib/games/finishBattle";
import { roomPath } from "@/lib/routes";
import { MOBILE_WALLET_NAME } from "@/lib/wallet/names";
import { bonk } from "./helpers/board";
import { createRoot } from "./helpers/dataRoot";

const context = vi.hoisted(() => ({ wallet: undefined as unknown, restoring: false, openConnect: () => {} }));
const chain = vi.hoisted(() => ({
  room: undefined as unknown,
  finish: undefined as unknown,
}));
vi.mock("@/components/SiteHeader", () => ({ SiteHeader: () => null }));
vi.mock("@/components/WalletContext", () => ({ useWallet: () => context }));
vi.mock("next/navigation", async (original) => ({
  ...(await original<typeof import("next/navigation")>()),
  useSearchParams: () => new URLSearchParams(location.search),
}));
vi.mock("@/lib/games/finishBattle", async (original) => ({
  ...(await original<typeof import("@/lib/games/finishBattle")>()),
  readBattle: async () => chain.room,
  finishBattle: (deps: FinishDeps) => (chain.finish as (deps: FinishDeps) => unknown)(deps),
}));

const id = "d".repeat(64);
const code = "eionepiece_25";
let browser: Window, host: HTMLElement, root: ReturnType<typeof createRoot>;
let ana: Address, ben: Address;
const now = () => BigInt(Math.floor(Date.now() / 1000));
/** A Battle whose second Pack was paid for `ago` seconds ago. */
function battle(ago: bigint, values: [bigint, bigint] = [0n, 0n]) {
  const slot = { state: "Paid", limit: now() - ago + 11_700n };
  const seats = [{ player: ana }, { player: ben }];
  return { mode: "battle", state: "Battle", values, slots: [slot, slot], seats } as unknown as FundedRoom;
}
beforeEach(async () => {
  ana = (await generateKeyPairSigner()).address;
  ben = (await generateKeyPairSigner()).address;
  context.wallet = { name: "Player", address: ana, signTransaction: async (b: Uint8Array) => b };
  browser = new Window({ url: `https://kasor.test${roomPath(bonk, code, id, "battle")}` });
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
  for (const key of ["matchMedia", "requestAnimationFrame", "cancelAnimationFrame"] as const)
    vi.stubGlobal(key, browser[key].bind(browser));
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  // The room server is down. The network answers.
  vi.stubGlobal("fetch", async (path: string) =>
    String(path).startsWith("/api/rooms")
      ? Response.json({ code: "ORIGIN_UNREACHABLE" }, { status: 503 })
      : Response.json({ jsonrpc: "2.0", id: 1, result: { context: { slot: 1 }, value: 1_000_000_000 } }),
  );
  host = document.createElement("div");
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  await browser.happyDOM.close();
  vi.unstubAllGlobals();
});
const button = (words: string) => [...host.querySelectorAll("button")].find((b) => b.textContent === words);
async function shown(check: () => unknown) {
  for (let i = 0; i < 200 && !check(); i++) await act(async () => new Promise((r) => setTimeout(r, 25)));
  expect(check(), host.textContent ?? "").toBeTruthy();
}
async function open() {
  await act(async () => root.render(<RoomLobby mint={bonk} />));
  await shown(() => /Could not load the room|Kasor can’t load this Battle/.test(host.textContent ?? ""));
  await act(async () => new Promise((r) => setTimeout(r, 100)));
}

it("lets a Player finish a late Battle while the room server is down", async () => {
  chain.room = battle(600n);
  let player: string | undefined;
  chain.finish = async (deps: FinishDeps) => {
    player = deps.player;
    deps.step("values");
    return { winner: 0, room: battle(600n, [31n, 22n]), missing: [] };
  };
  await open();
  await shown(() => button("Finish this Battle"));
  await act(async () => button("Finish this Battle")?.click());
  await shown(() => host.textContent?.includes("You won both Cards"));
  expect(player).toBe(ana);
  expect(button("Finish this Battle")).toBeUndefined();
});
it("does not send a Player who lost to Cards they did not get", async () => {
  chain.room = battle(600n);
  chain.finish = async () => ({ winner: 1, room: battle(600n, [22n, 31n]), missing: [] });
  await open();
  await shown(() => button("Finish this Battle"));
  await act(async () => button("Finish this Battle")?.click());
  await shown(() => host.textContent?.includes("won both Cards"));
  expect(host.textContent).not.toContain("See your Cards");
});
it("offers to send the Cards once both values are in", async () => {
  chain.room = battle(600n, [31n, 22n]);
  await open();
  await shown(() => button("Send the Cards"));
});
it.each([
  ["on time", () => battle(60n)],
  ["past its value cutoff", () => battle(8_200n)],
  ["over", () => undefined],
])("offers nothing for a Battle that is %s", async (_, room) => {
  chain.room = room();
  await open();
  expect([button("Finish this Battle"), button("Send the Cards")]).toEqual([undefined, undefined]);
});
it("offers nothing to a wallet that is not in the Battle", async () => {
  chain.room = battle(600n);
  context.wallet = { ...(context.wallet as object), address: (await generateKeyPairSigner()).address };
  await open();
  expect(button("Finish this Battle")).toBeUndefined();
});

it("waits for a tap before each approval in a phone's wallet app", async () => {
  chain.room = battle(600n);
  context.wallet = { ...(context.wallet as object), name: MOBILE_WALLET_NAME };
  const asked: string[] = [];
  chain.finish = async (deps: FinishDeps) => {
    for (const step of ["values", "cards"] as const) {
      deps.step(step);
      await deps.submit([]).catch(() => undefined);
      asked.push(step);
    }
    return { winner: 0, room: battle(600n, [31n, 22n]), missing: [] };
  };
  await open();
  await shown(() => button("Finish this Battle"));
  await act(async () => button("Finish this Battle")?.click());
  await shown(() => button("Approve both prices"));
  expect(asked).toEqual([]);
  await act(async () => button("Approve both prices")?.click());
  await shown(() => button("Send the Cards"));
  expect(asked).toEqual(["values"]);
  await act(async () => button("Send the Cards")?.click());
  await shown(() => host.textContent?.includes("You won both Cards"));
});
it("says in its own words that the network could not be read", async () => {
  chain.room = battle(600n);
  chain.finish = () => Promise.reject(new FinishError("no-room", { cause: new Error("RPC x returned 429") }));
  await open();
  await shown(() => button("Finish this Battle"));
  await act(async () => button("Finish this Battle")?.click());
  await shown(
    () =>
      document.body.textContent?.includes("Could not read this Battle") ||
      host.textContent?.includes("Could not read this Battle"),
  );
  expect(`${host.textContent}${document.body.textContent}`).not.toContain("429");
});
