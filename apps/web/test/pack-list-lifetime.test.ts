import { afterEach, expect, it, vi } from "vitest";
import type { Pack } from "../src/lib/packs";

const list = vi.hoisted(() => ({ at: 0, packs: [] as Pack[] }));
vi.mock("@/server/packCatalogue", () => ({ catalogue: async () => list }));

const { GET } = await import("../src/app/api/packs/route");

afterEach(() => vi.restoreAllMocks());

const secondsAt = async (ageMs: number) => {
  vi.spyOn(Date, "now").mockReturnValue(list.at + ageMs);
  const policy = (await GET()).headers.get("cache-control") ?? "";
  return Number(/s-maxage=(\d+)/.exec(policy)?.[1] ?? 0);
};

it("shares a fresh list at the edge until it is due for a rebuild", async () => {
  expect(await secondsAt(5000)).toBe(35);
});

it("once due, holds the list at the edge for the rest of its minute, so a slow rebuild lands before visitors go past the edge", async () => {
  expect(await secondsAt(40_000)).toBe(19);
});

it("never lets an edge copy outlive the minute a pack list may be shown for, counting the browser's second of revalidation", async () => {
  for (let age = 0; age <= 58_000; age += 100) {
    const seconds = await secondsAt(age);
    expect(seconds, `at ${age} ms`).toBeGreaterThanOrEqual(1);
    expect(age / 1000 + seconds + 1, `at ${age} ms`).toBeLessThanOrEqual(60);
  }
});

it("keeps sharing a list whose rebuild runs late, a second at a time, so visitors are not all sent past the edge", async () => {
  expect(await secondsAt(70_000)).toBe(1);
});
