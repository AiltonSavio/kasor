import { Window } from "happy-dom";
import { act } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { battleFixture } from "@/app/dev/games/battleFixture";
import { roomFixture } from "@/app/dev/games/roomFixture";
import { RoomPanel } from "@/components/tokens/RoomLobby";
import { createRoot } from "./helpers/dataRoot";

vi.mock("@/components/SiteHeader", () => ({ SiteHeader: () => null }));
vi.mock("@/lib/packFace", async (original) => ({
  ...(await original<typeof import("@/lib/packFace")>()),
  packFaceUrl: async () => "face.png",
}));
/** The 3D Packs, with the test saying when each one bursts and leaves. */
const packs = vi.hoisted(() => ({
  broken: false,
  warming: undefined as Promise<void> | undefined,
  built: 0,
  disposed: 0,
  opened: new Set<number>(),
  left: new Set<number>(),
  burst: [false, false],
  gone: [false, false],
}));
vi.mock("@/components/rip3d/room-packs", () => ({
  createRenderer: () => {
    if (packs.broken) throw new Error("no WebGL");
    return { setPixelRatio() {}, dispose() {} };
  },
  loadTexture: async () => ({ texture: {} }),
  RoomPacks: class {
    constructor() {
      packs.built++;
    }
    resize() {}
    async warm() {
      await packs.warming;
    }
    place() {}
    open(i: number) {
      packs.opened.add(i);
    }
    leave(i: number) {
      packs.left.add(i);
    }
    update() {
      return [0, 1].map((i) => ({ burst: packs.burst[i], gone: packs.gone[i] || packs.left.has(i) }));
    }
    dispose() {
      packs.disposed++;
    }
  },
}));

let browser: Window;
let reduced = false;
let host: HTMLElement;
let root: ReturnType<typeof createRoot>;
beforeEach(() => {
  reduced = false;
  Object.assign(packs, {
    broken: false,
    warming: undefined,
    built: 0,
    disposed: 0,
    burst: [false, false],
    gone: [false, false],
  });
  packs.opened.clear();
  packs.left.clear();
  browser = new Window({ url: "https://kasor.test" });
  vi.stubGlobal("self", browser);
  for (const key of [
    "window",
    "document",
    "history",
    "location",
    "MutationObserver",
    "HTMLElement",
    "Node",
    "Element",
    "getComputedStyle",
  ] as const)
    vi.stubGlobal(key, browser[key]);
  for (const key of [
    "requestAnimationFrame",
    "cancelAnimationFrame",
    "addEventListener",
    "removeEventListener",
  ] as const)
    vi.stubGlobal(key, browser[key].bind(browser));
  for (const [key, size] of Object.entries({ devicePixelRatio: 2, innerWidth: 390, innerHeight: 844 }))
    vi.stubGlobal(key, size);
  vi.stubGlobal("matchMedia", () => ({ matches: reduced, addEventListener() {}, removeEventListener() {} }));
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("fetch", async () => Response.json({}, { status: 503 }));
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  await browser.happyDOM.close();
  vi.unstubAllGlobals();
});
const show = async (moment: string) => {
  const fixture = roomFixture(moment);
  if (!fixture) throw new Error(moment);
  await act(async () => root.render(<RoomPanel {...fixture} />));
};
const opening = () => host.querySelector<HTMLElement>(".room-opening")?.dataset ?? {};
const until = (ready: () => void) =>
  vi.waitFor(
    async () => {
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 5));
      });
      ready();
    },
    { timeout: 3000, interval: 5 },
  );
const said = () => host.querySelector(".room-taken")?.textContent;
const values = () => [...host.querySelectorAll(".face-value")].map((el) => el.textContent);

it("holds each Card's value back until its own Pack has burst, then takes the 3D Packs away", async () => {
  await show("play-assigning");
  await show("play-opening");
  // Only the other Player's Card is in: their Pack opens, this Player's stays shut.
  await until(() => expect(opening()).toMatchObject({ near: "shut", far: "due", scene: "3d" }));
  await until(() => expect([...packs.opened]).toEqual([1]));
  expect(values()).toEqual(["", ""]);
  packs.burst[1] = true;
  await until(() => expect(opening()).toMatchObject({ near: "shut", far: "out" }));
  expect(values()[0]).toBe("");
  expect(values()[1]).toMatch(/^\$/);

  await show("play-finished");
  await until(() => expect(opening()).toMatchObject({ near: "due", far: "out" }));
  await until(() => expect(packs.opened.has(0)).toBe(true));
  expect(values()[0]).toBe("");
  packs.burst[0] = true;
  await until(() => expect(opening()).toMatchObject({ near: "out", far: "out" }));
  expect(host.querySelector("canvas")).toBeTruthy();
  packs.gone = [true, true];
  await until(() => expect(opening().scene).toBe("over"));
  expect(host.querySelector("canvas")).toBeNull();
  expect(packs).toMatchObject({ built: 1, disposed: 1 });
  expect(host.textContent).toContain("You got Roronoa Zoro OP01-025");
});
it("names this Player's Card only once their own Pack has burst, however long the 3D Packs take to load", async () => {
  let warmed = () => {};
  packs.warming = new Promise((resolve) => {
    warmed = resolve;
  });
  await show("play-assigning");
  await show("play-finished");
  const held = "You got the $50 PackOpening it now.";
  await until(() => expect(packs.built).toBe(1));
  expect(opening()).toMatchObject({ scene: "loading", held: "true" });
  expect(said()).toBe(held);

  warmed();
  await until(() => expect(opening()).toMatchObject({ near: "due", held: "true" }));
  packs.burst[1] = true;
  await until(() => expect(opening()).toMatchObject({ near: "due", far: "out" }));
  expect(said()).toBe(held);

  packs.burst[0] = true;
  await until(() => expect(opening().near).toBe("out"));
  expect(opening().held).toBeUndefined();
  expect(said()).toContain("You got Roronoa Zoro OP01-025");
});
it("plays nothing again for a Player who comes back to open Cards", async () => {
  await show("play-finished");
  expect(opening()).toMatchObject({ near: "seen", far: "seen", scene: "over" });
  expect(values()).toEqual(["$61.20", "$24.80"]);
  expect(packs.built).toBe(0);
});
it("still opens this Player's own Pack when only the other Card was out before they came", async () => {
  await show("play-opening");
  await until(() => expect([...packs.left]).toEqual([1]));
  await show("play-finished");
  await until(() => expect(opening()).toMatchObject({ near: "due", far: "seen" }));
  packs.burst[0] = true;
  await until(() => expect(opening().near).toBe("out"));
});
it("leaves a Pack whose price was paid back to the page", async () => {
  await show("play-assigning");
  await show("play-paid-back");
  await until(() => expect([...packs.left]).toEqual([0]));
  packs.burst[1] = true;
  packs.gone[1] = true;
  await until(() => expect(opening().scene).toBe("over"));
  expect(host.textContent).toContain("You got $50 back");
});
it.each(["no WebGL", "less motion"])("shows both Cards at once with %s", async (why) => {
  packs.broken = why === "no WebGL";
  reduced = why === "less motion";
  const logged = vi.spyOn(console, "error").mockImplementation(() => {});
  await show("play-assigning");
  await show("play-finished");
  await until(() => expect(opening()).toMatchObject({ near: "out", far: "out", scene: "flat" }));
  expect(logged.mock.calls.length).toBe(packs.broken ? 1 : 0);
  logged.mockRestore();
  expect(host.querySelector("canvas")).toBeNull();
  expect(host.textContent).toContain("You got Roronoa Zoro OP01-025");
});

const battle = async (moment: string, late?: 0 | 1) => {
  const fixture = battleFixture(moment);
  if (!fixture?.result.play) throw new Error(moment);
  if (late !== undefined) fixture.result.play.packs[late].card = undefined;
  await act(async () => root.render(<RoomPanel {...fixture} />));
};
it("opens a Pack Battle with the same 3D Packs, both together, and names nobody before they burst", async () => {
  await battle("packs-bought");
  expect(packs.built).toBe(0);
  // The other Player's Card is late: neither Pack opens without it.
  await battle("win", 1);
  await until(() => expect(opening()).toMatchObject({ near: "due", far: "shut", scene: "3d" }));
  expect([...packs.opened]).toEqual([]);
  await battle("win");
  await until(() => expect([...packs.opened].sort()).toEqual([0, 1]));
  expect(values()).toEqual(["", ""]);
  expect(host.textContent).not.toMatch(/Both Cards|\bwon\b/);
  packs.burst = [true, true];
  await until(() => expect(opening()).toMatchObject({ near: "out", far: "out" }));
  for (const value of values()) expect(value).toMatch(/^\$/);
  expect(host.textContent).not.toMatch(/Both Cards|\bwon\b/);
  expect(packs.built).toBe(1);
});
it("opens a Pack Battle without the 3D Packs when they cannot start", async () => {
  packs.broken = true;
  vi.spyOn(console, "error").mockImplementation(() => {});
  await battle("packs-bought");
  await battle("loss");
  await until(() => expect(opening()).toMatchObject({ near: "out", far: "out", scene: "flat" }));
});
