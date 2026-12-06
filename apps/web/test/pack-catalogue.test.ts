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
  expect((await read(store, build, (job) => jobs.push(job)))?.packs).toEqual(packs);
  expect(build).not.toHaveBeenCalled();
  await jobs[0]?.();
  expect(build).toHaveBeenCalledOnce();
  expect(store.write).not.toHaveBeenCalled();
  expect((await read(store, build, (job) => jobs.push(job)))?.packs).toEqual(packs);
  expect(jobs).toHaveLength(1);
});

it("returns immediately on an empty store and shares the first build across requests", async () => {
  const packs = [{ code: "pokemon_25" }] as Pack[];
  let saved: { packs: Pack[]; at: number } | undefined;
  const store = {
    read: async () => saved,
    write: async (next: { packs: Pack[]; at: number }) => {
      saved = next;
    },
  };
  const build = vi.fn(async () => packs);
  const jobs: (() => Promise<unknown>)[] = [];
  const read = createCatalogue();
  const visit = () => read(store, build, (job) => jobs.push(job));
  expect(await Promise.all([visit(), visit()])).toEqual([undefined, undefined]);
  expect(build).not.toHaveBeenCalled();
  await Promise.all(jobs.map((job) => job()));
  expect(build).toHaveBeenCalledOnce();
  expect((await visit())?.packs).toEqual(packs);
});

it("replaces a sold-out pack before the minute expires when its background rebuild succeeds", async () => {
  const now = vi.spyOn(Date, "now").mockReturnValue(55000);
  try {
    const pack = { code: "pokemon_25" } as Pack;
    let saved = { packs: [pack], at: 0 };
    const store = {
      read: async () => saved,
      write: async (list: typeof saved) => {
        saved = list;
      },
    };
    const jobs: (() => Promise<unknown>)[] = [];
    const visit = () =>
      read(
        store,
        async () => [],
        (job) => jobs.push(job),
      );
    const read = createCatalogue();
    expect((await visit())?.packs).toEqual([pack]);
    await jobs[0]?.();
    now.mockReturnValue(60000);
    expect((await visit())?.packs).toEqual([]);
    expect(jobs).toHaveLength(1);
  } finally {
    now.mockRestore();
  }
});

it("starts the rebuild as soon as the edge can no longer hold the list for a whole second", async () => {
  const now = vi.spyOn(Date, "now").mockReturnValue(54_500);
  try {
    const store = { read: async () => ({ at: 0, packs: [] as Pack[] }), write: vi.fn() };
    const jobs: (() => Promise<unknown>)[] = [];
    await createCatalogue()(
      store,
      async () => [],
      (job) => jobs.push(job),
    );
    expect(jobs).toHaveLength(1);
  } finally {
    now.mockRestore();
  }
});

it("dates a rebuilt list from when its build started, so the build's own time counts toward its age", async () => {
  const now = vi.spyOn(Date, "now").mockReturnValue(60_000);
  try {
    const store = { read: async () => ({ at: 0, packs: [] as Pack[] }), write: vi.fn() };
    const jobs: (() => Promise<unknown>)[] = [];
    const build = async () => {
      now.mockReturnValue(64_000);
      return [];
    };
    await createCatalogue()(store, build, (job) => jobs.push(job));
    await jobs[0]?.();
    expect(store.write).toHaveBeenCalledWith({ packs: [], at: 60_000 });
  } finally {
    now.mockRestore();
  }
});
