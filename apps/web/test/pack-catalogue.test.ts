import { afterEach, expect, it, vi } from "vitest";
import type { Pack } from "../src/lib/packs";
import {
  type Catalogue,
  catalogueKeeper,
  readCatalogue,
  readCatalogueOrBuild,
} from "../src/server/catalogueStore";

afterEach(() => vi.restoreAllMocks());

const packs = [{ code: "pokemon_25" }] as Pack[];

function stored(first?: Catalogue) {
  let saved = first;
  return {
    read: async () => saved,
    write: vi.fn(async (list: Catalogue) => {
      saved = list;
    }),
  };
}

/** One visitor's read, with the rebuild it was handed kept to run when the test says. */
function visitor(keeper: ReturnType<typeof catalogueKeeper>, build: () => Promise<Pack[]>) {
  const jobs: (() => Promise<unknown>)[] = [];
  const visit = () => readCatalogue(keeper, build, (job) => jobs.push(job));
  return { visit, jobs, runJobs: () => Promise.all(jobs.splice(0).map((job) => job())) };
}

it("answers at once with the last good list while its rebuild is still running", async () => {
  vi.spyOn(Date, "now").mockReturnValue(50_000);
  const keeper = catalogueKeeper(stored({ at: 0, packs }));
  const { visit, runJobs } = visitor(keeper, () => new Promise<Pack[]>(() => undefined));
  expect((await visit())?.packs).toEqual(packs);
  void runJobs();
  expect((await visit())?.packs).toEqual(packs);
});

it("keeps the last good list when a rebuild fails, and waits before trying again", async () => {
  const now = vi.spyOn(Date, "now").mockReturnValue(50_000);
  const store = stored({ at: 0, packs });
  const keeper = catalogueKeeper(store);
  const build = vi.fn(async (): Promise<Pack[]> => {
    throw new Error("machine list unavailable");
  });
  const { visit, jobs, runJobs } = visitor(keeper, build);
  expect((await visit())?.packs).toEqual(packs);
  await runJobs();
  expect(build).toHaveBeenCalledOnce();
  expect(store.write).not.toHaveBeenCalled();
  expect((await visit())?.packs).toEqual(packs);
  expect(jobs).toHaveLength(0);
  now.mockReturnValue(55_001);
  await visit();
  expect(jobs).toHaveLength(1);
});

it("hands one rebuild to one visitor: an empty store answers nothing at once and is filled by a single build", async () => {
  const keeper = catalogueKeeper(stored());
  const build = vi.fn(async () => packs);
  const { visit, runJobs } = visitor(keeper, build);
  expect(await Promise.all([visit(), visit(), visit()])).toEqual([undefined, undefined, undefined]);
  await runJobs();
  expect(build).toHaveBeenCalledOnce();
  expect((await visit())?.packs).toEqual(packs);
});

it("lets another visitor rebuild when the one that was handed it never reports back", async () => {
  const now = vi.spyOn(Date, "now").mockReturnValue(40_000);
  const keeper = catalogueKeeper(stored({ at: 0, packs }));
  const { visit, jobs } = visitor(keeper, async () => packs);
  await visit();
  jobs.length = 0;
  now.mockReturnValue(45_000);
  await visit();
  expect(jobs).toHaveLength(0);
  now.mockReturnValue(70_001);
  await visit();
  expect(jobs).toHaveLength(1);
});

it("starts the rebuild at its rebuild point, counted in whole seconds as the edge counts", async () => {
  vi.spyOn(Date, "now").mockReturnValue(39_500);
  const { visit, jobs } = visitor(catalogueKeeper(stored({ at: 0, packs })), async () => packs);
  await visit();
  expect(jobs).toHaveLength(1);
});

it("replaces a sold-out pack within the minute when its rebuild succeeds", async () => {
  const now = vi.spyOn(Date, "now").mockReturnValue(40_000);
  const { visit, runJobs } = visitor(catalogueKeeper(stored({ at: 0, packs })), async () => []);
  expect((await visit())?.packs).toEqual(packs);
  await runJobs();
  now.mockReturnValue(45_000);
  expect((await visit())?.packs).toEqual([]);
});

it("dates a rebuilt list from when its build started, so the build's own time counts toward its age", async () => {
  const now = vi.spyOn(Date, "now").mockReturnValue(60_000);
  const store = stored({ at: 0, packs });
  const { visit, runJobs } = visitor(catalogueKeeper(store), async () => {
    now.mockReturnValue(64_000);
    return [];
  });
  await visit();
  await runJobs();
  expect(store.write).toHaveBeenCalledWith({ packs: [], at: 60_000 });
});

it("a checkout on a server that has just started waits for the first build, shared by every checkout", async () => {
  const keeper = catalogueKeeper(stored());
  const build = vi.fn(async () => packs);
  const later = vi.fn();
  const read = () => readCatalogueOrBuild(keeper, build, later);
  const lists = await Promise.all([read(), read(), read()]);
  expect(lists.map((list) => list?.packs)).toEqual([packs, packs, packs]);
  expect(build).toHaveBeenCalledOnce();
  expect(later).not.toHaveBeenCalled();
  expect((await read())?.packs).toEqual(packs);
  expect(build).toHaveBeenCalledOnce();
});

it("a checkout whose first build fails answers nothing, and the next checkout builds again", async () => {
  const keeper = catalogueKeeper(stored());
  const build = vi
    .fn<() => Promise<Pack[]>>()
    .mockRejectedValueOnce(new Error("vault down"))
    .mockResolvedValue(packs);
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
  expect(await readCatalogueOrBuild(keeper, build, vi.fn())).toBeUndefined();
  expect((await readCatalogueOrBuild(keeper, build, vi.fn()))?.packs).toEqual(packs);
  expect(build).toHaveBeenCalledTimes(2);
});

it("a caller that needs a newer list than the stored one waits for a fresh build", async () => {
  const fresh = [{ code: "pokemon_50" }] as Pack[];
  const keeper = catalogueKeeper(stored({ at: Date.now() - 61_000, packs }));
  const build = vi.fn(async () => fresh);
  const read = () => readCatalogueOrBuild(keeper, build, vi.fn(), 60_000);
  expect((await Promise.all([read(), read()])).map((list) => list?.packs)).toEqual([fresh, fresh]);
  expect(build).toHaveBeenCalledOnce();
  expect((await read())?.packs).toEqual(fresh);
  expect(build).toHaveBeenCalledOnce();
});
