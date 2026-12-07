import { afterEach, expect, it, vi } from "vitest";
import type { Pack } from "../src/lib/packs";
import { answerPackList, type CatalogueKeeper, readCatalogue } from "../src/server/catalogueStore";
import { REFRESH_AT_HEADER } from "../src/server/publicCache";

afterEach(() => vi.restoreAllMocks());

const packs = [{ code: "pokemon_25" }] as Pack[];
const keeperWith = (read: CatalogueKeeper["read"]): CatalogueKeeper => ({
  read,
  built: vi.fn(async () => undefined),
  failed: vi.fn(async () => undefined),
});
const answerAt = (ageMs: number) => {
  vi.spyOn(Date, "now").mockReturnValue(ageMs);
  return answerPackList(() =>
    readCatalogue(
      keeperWith(async () => ({ list: { at: 0, packs }, rebuild: false })),
      async () => packs,
      () => undefined,
    ),
  );
};
const secondsAt = async (ageMs: number) =>
  Number(/s-maxage=(\d+)/.exec((await answerAt(ageMs)).headers.get("cache-control") ?? "")?.[1] ?? 0);

const refreshAt = async (ageMs: number) => Number((await answerAt(ageMs)).headers.get(REFRESH_AT_HEADER));

it("answers the stored list, shared at the edge for the rest of its minute and refreshed from its rebuild point", async () => {
  const answer = await answerAt(5000);
  expect(answer.status).toBe(200);
  expect(await answer.json()).toEqual({ packs });
  expect(await secondsAt(5000)).toBe(54);
  expect(await refreshAt(5000)).toBe(40_000);
});

it("once due, asks the edge to refresh again every two seconds until the rebuilt list replaces it", async () => {
  expect(await secondsAt(40_000)).toBe(19);
  expect(await refreshAt(40_000)).toBe(42_000);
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

it("says the list is away, never cached, when the store is empty or cannot be read", async () => {
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
  for (const read of [
    async () => ({ list: undefined, rebuild: false }),
    async () => {
      throw new Error("store unavailable");
    },
  ]) {
    const answer = await answerPackList(() =>
      readCatalogue(
        keeperWith(read),
        async () => packs,
        () => undefined,
      ),
    );
    expect(answer.status).toBe(503);
    expect(answer.headers.get("cache-control")).toBe("no-store");
  }
});
