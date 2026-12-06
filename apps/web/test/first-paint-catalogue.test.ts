import { expect, it, vi } from "vitest";
import type { Pack } from "../src/lib/packs";

const read = vi.hoisted(() => vi.fn());
vi.mock("../src/server/host", () => ({
  sharedObjects: () => undefined,
  publicCatalogue: () => ({ catalogue: read }),
}));
const { packsForFirstPaint } = await import("../src/server/packCatalogue");

it("uses the same complete catalogue for first paint even when the shared read takes over 100ms", async () => {
  const packs = [{ code: "pokemon_25" }] as Pack[];
  read.mockImplementationOnce(async () => {
    await new Promise((r) => setTimeout(r, 110));
    return { list: { at: Date.now(), packs }, rebuild: false };
  });
  expect((await packsForFirstPaint())?.packs).toBe(packs);
});

it("allows the screen to retry an unavailable catalogue", async () => {
  read.mockRejectedValueOnce(new Error("store unavailable"));
  expect(await packsForFirstPaint()).toBeUndefined();
});
