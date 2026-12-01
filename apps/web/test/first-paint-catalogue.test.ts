// Ticket 59: the main page reads the pack list from a cache that outlives one server instance, and never waits for a cold
// one: a cold cache gives the skeleton, as before, while the read goes on for the next visit.
import { describe, expect, it, vi } from "vitest";
import type { Pack } from "../src/lib/packs";

vi.mock("next/server", () => ({ after: () => undefined }));
vi.mock("next/cache", () => ({ unstable_cache: (fn: () => unknown) => fn, revalidateTag: () => undefined }));

const { packsForFirstPaint } = await import("../src/server/packCatalogue");
const list = [{ code: "pokemon_25", name: "Pokémon Meadow" }] as unknown as Pack[];

describe("the pack list for the first paint", () => {
  it("is the cached list when the cache answers at once", async () => {
    expect(await packsForFirstPaint(async () => list)).toBe(list);
  });

  it("is nothing on a cold cache, and the read carries on for the next visit", async () => {
    let finished = false;
    const slow = () =>
      new Promise<Pack[]>((resolve) =>
        setTimeout(() => {
          finished = true;
          resolve(list);
        }, 300),
      );
    expect(await packsForFirstPaint(slow, 20)).toBeUndefined();
    expect(finished).toBe(false);
    await new Promise((r) => setTimeout(r, 400));
    expect(finished).toBe(true);
  });

  it("hands a cold read to the host to finish after the response, so a host that ends work with the response still fills it", async () => {
    const kept: (() => Promise<unknown>)[] = [];
    const slow = () => new Promise<Pack[]>((resolve) => setTimeout(() => resolve(list), 100));
    expect(await packsForFirstPaint(slow, 10, (work) => kept.push(work))).toBeUndefined();
    expect(kept).toHaveLength(1);
    expect(await kept[0]?.()).toBe(list);
    expect(
      await packsForFirstPaint(
        async () => list,
        50,
        (work) => kept.push(work),
      ),
    ).toBe(list);
    expect(kept).toHaveLength(1);
  });

  it("is nothing when the list cannot be read whole", async () => {
    expect(
      await packsForFirstPaint(() => Promise.reject(new Error("the pack list is incomplete"))),
    ).toBeUndefined();
  });
});
