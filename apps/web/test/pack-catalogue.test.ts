import { afterEach, describe, expect, it, vi } from "vitest";
import type { Pack } from "../src/lib/packs";
import {
  type Catalogue,
  catalogueKeeper,
  readCatalogue,
  readFreshCatalogue,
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

describe("a read that judges on the list (the token Packs)", () => {
  const young = { maxAgeMs: 50_000, waitMs: 200, pollMs: 10 };
  const fresh = (keeper: ReturnType<typeof catalogueKeeper>, build: () => Promise<Pack[]>) =>
    readFreshCatalogue(keeper, build, () => undefined, young);

  it("rebuilds a list past its age inside the request and answers the new one", async () => {
    vi.spyOn(Date, "now").mockReturnValue(61_000);
    const store = stored({ at: 0, packs });
    const build = vi.fn(async () => []);
    const kept: Promise<unknown>[] = [];
    const list = await readFreshCatalogue(catalogueKeeper(store), build, (job) => kept.push(job()), young);
    expect(list).toEqual({ at: 61_000, packs: [] });
    // The build is also kept alive past the answer, so a visitor hanging up does not cancel it.
    expect(await Promise.all(kept)).toEqual([{ at: 61_000, packs: [] }]);
    expect(build).toHaveBeenCalledOnce();
    expect(store.write).toHaveBeenCalledWith({ at: 61_000, packs: [] });
  });

  it("answers a young list at once and leaves its due rebuild for after the answer", async () => {
    vi.spyOn(Date, "now").mockReturnValue(45_000);
    const build = vi.fn(async () => []);
    const jobs: (() => Promise<unknown>)[] = [];
    const list = await readFreshCatalogue(
      catalogueKeeper(stored({ at: 0, packs })),
      build,
      (job) => jobs.push(job),
      young,
    );
    expect(list).toEqual({ at: 0, packs });
    expect(build).not.toHaveBeenCalled();
    expect(jobs).toHaveLength(1);
  });

  it("waits for the rebuild another visitor holds instead of building a second time", async () => {
    const now = vi.spyOn(Date, "now").mockReturnValue(61_000);
    const keeper = catalogueKeeper(stored({ at: 0, packs }));
    const other = visitor(keeper, async () => []);
    await other.visit();
    const build = vi.fn(async () => packs);
    const waiting = fresh(keeper, build);
    await other.runJobs();
    now.mockReturnValue(61_050);
    expect(await waiting).toEqual({ at: 61_000, packs: [] });
    expect(build).not.toHaveBeenCalled();
  });

  it("answers the old list when the visitor holding the rebuild has not landed it in time", async () => {
    let clock = 61_000;
    vi.spyOn(Date, "now").mockImplementation(() => (clock += 20));
    const keeper = catalogueKeeper(stored({ at: 0, packs }));
    await visitor(keeper, async () => []).visit();
    const build = vi.fn(async () => []);
    expect(await fresh(keeper, build)).toEqual({ at: 0, packs });
    expect(build).not.toHaveBeenCalled();
  });

  it("answers the old list when the rebuild fails, so the caller refuses it, and backs off as before", async () => {
    vi.spyOn(Date, "now").mockReturnValue(61_000);
    const store = stored({ at: 0, packs });
    const keeper = catalogueKeeper(store);
    const failing = async (): Promise<Pack[]> => {
      throw new Error("machine list unavailable");
    };
    expect(await fresh(keeper, failing)).toEqual({ at: 0, packs });
    expect(store.write).not.toHaveBeenCalled();
    expect((await keeper.read()).rebuild).toBe(false);
  });
});
