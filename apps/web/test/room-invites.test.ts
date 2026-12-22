import { afterEach, expect, it, vi } from "vitest";

const id = (n: number) => n.toString(16).padStart(64, "0");
const secret = "a".repeat(32);
afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetModules();
});
function device() {
  const kept = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (k: string) => kept.get(k) ?? null,
    setItem: (k: string, v: string) => void kept.set(k, v),
  });
  return kept;
}
/** The module as a page that was just opened has it. */
const page = async () => {
  vi.resetModules();
  return import("@/lib/games/invites");
};

it("has a room's invite after the page was closed and opened again, and no other room's", async () => {
  device();
  (await page()).keepInvite(id(1), secret);
  const { keptInvite } = await page();
  expect(keptInvite(id(1))).toBe(secret);
  expect(keptInvite(id(2))).toBe("");
});
it("keeps the newest twenty", async () => {
  device();
  const { keepInvite, keptInvite } = await page();
  for (let n = 1; n <= 21; n++) keepInvite(id(n), secret);
  expect([keptInvite(id(1)), keptInvite(id(2)), keptInvite(id(21))]).toEqual(["", secret, secret]);
});
it("keeps the invite for the life of the page when the browser stores nothing, and survives a broken value", async () => {
  vi.stubGlobal("localStorage", {
    getItem: () => {
      throw new Error("blocked");
    },
    setItem: () => {
      throw new Error("blocked");
    },
  });
  const blocked = await page();
  blocked.keepInvite(id(1), secret);
  expect(blocked.keptInvite(id(1))).toBe(secret);
  device().set("kasor:room-invites", '{"x":');
  expect((await page()).keptInvite(id(1))).toBe("");
  device().set("kasor:room-invites", JSON.stringify({ [id(1)]: "<script>" }));
  expect((await page()).keptInvite(id(1))).toBe("");
});
