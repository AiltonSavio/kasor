import { expect, it, vi } from "vitest";
import type { Pack } from "../src/lib/packs";
import { createCatalogue } from "../src/server/catalogueStore";

it("serves the shared last good list before rebuilding and preserves it when the rebuild fails", async () => {
  const packs = [{ code: "pokemon_25" }] as Pack[];
  const store = { read: async () => ({ at: 1, packs }), write: vi.fn() };
  const build = vi.fn(async () => {
    throw new Error("machine list unavailable");
  });
  const jobs: (() => Promise<unknown>)[] = [];
  const read = createCatalogue();
  expect((await read(store, build, (job) => jobs.push(job))).packs).toEqual(packs);
  expect(build).not.toHaveBeenCalled();
  await jobs[0]?.();
  expect(build).toHaveBeenCalledOnce();
  expect(store.write).not.toHaveBeenCalled();
  expect((await read(store, build, (job) => jobs.push(job))).packs).toEqual(packs);
});
