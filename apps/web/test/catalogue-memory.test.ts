import { afterEach, expect, it, vi } from "vitest";
import type { Pack } from "../src/lib/packs";
import { type Catalogue, type CatalogueKeeper, catalogueMemory } from "../src/server/catalogueStore";

afterEach(() => vi.restoreAllMocks());

const older = { at: 0, packs: [{ code: "pokemon_25" }] as Pack[] };
const newer = { at: 20_000, packs: [] as Pack[] };

function store(...reads: (Catalogue | undefined | Error | "never")[]) {
  const keeper = {
    read: vi.fn(async () => {
      const next = reads.length > 1 ? reads.shift() : reads[0];
      if (next === "never") return new Promise<never>(() => undefined);
      if (next instanceof Error) throw next;
      return { list: next, rebuild: false };
    }),
    built: vi.fn(async () => undefined),
    failed: vi.fn(async () => undefined),
  } satisfies CatalogueKeeper;
  return keeper;
}

/** One server's visitors, with the work each answer leaves behind kept to run when the test says. */
function server(keeper: CatalogueKeeper, build: () => Promise<Pack[]> = async () => []) {
  const memory = catalogueMemory();
  const jobs: (() => Promise<unknown>)[] = [];
  const later = (job: () => Promise<unknown>) => jobs.push(job);
  const runJobs = async () => {
    while (jobs.length) await Promise.all(jobs.splice(0).map((job) => job()));
  };
  return { visit: () => memory.read(keeper, build, later), jobs, runJobs };
}

it("waits for the store on a server's first visit, as it has nothing to answer from yet", async () => {
  vi.spyOn(Date, "now").mockReturnValue(10_000);
  const keeper = store(older);
  const { visit, jobs } = server(keeper);
  expect(await visit()).toEqual(older);
  expect(keeper.read).toHaveBeenCalledOnce();
  expect(jobs).toHaveLength(0);
});

it("answers the next visit from the list it kept, without waiting for the store, and reads the store after", async () => {
  vi.spyOn(Date, "now").mockReturnValue(10_000);
  const keeper = store(older, "never");
  const { visit, jobs } = server(keeper);
  await visit();
  expect(await visit()).toEqual(older);
  expect(keeper.read).toHaveBeenCalledOnce();
  expect(jobs).toHaveLength(1);
});

it("answers the visit after that from the newer list the store gave after the answer", async () => {
  vi.spyOn(Date, "now").mockReturnValue(25_000);
  const { visit, runJobs } = server(store(older, newer));
  await visit();
  await visit();
  await runJobs();
  expect(await visit()).toEqual(newer);
});

it("never swaps a kept list for an older one", async () => {
  vi.spyOn(Date, "now").mockReturnValue(25_000);
  const { visit, runJobs } = server(store(newer, older));
  await visit();
  await visit();
  await runJobs();
  expect(await visit()).toEqual(newer);
});

it("waits for the store once the kept list is too old to share for a second within its minute", async () => {
  const now = vi.spyOn(Date, "now").mockReturnValue(10_000);
  const keeper = store(older, newer);
  const { visit, jobs } = server(keeper);
  await visit();
  now.mockReturnValue(58_000);
  expect(await visit()).toEqual(older);
  now.mockReturnValue(58_001);
  expect(await visit()).toEqual(newer);
  expect(keeper.read).toHaveBeenCalledTimes(2);
  expect(jobs).toHaveLength(1);
});

it("runs a rebuild the after-answer read is handed, and answers from the rebuilt list", async () => {
  const now = vi.spyOn(Date, "now").mockReturnValue(10_000);
  const keeper = store(older);
  const { visit, runJobs } = server(keeper, async () => newer.packs);
  await visit();
  now.mockReturnValue(45_000);
  keeper.read.mockResolvedValueOnce({ list: older, rebuild: true });
  expect(await visit()).toEqual(older);
  await runJobs();
  expect(keeper.built).toHaveBeenCalledWith({ at: 45_000, packs: newer.packs });
  expect(await visit()).toEqual({ at: 45_000, packs: newer.packs });
});

it("keeps answering from the kept list when the store cannot be read after an answer", async () => {
  vi.spyOn(Date, "now").mockReturnValue(10_000);
  const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
  const { visit, runJobs } = server(store(older, new Error("store unavailable")));
  await visit();
  await visit();
  await runJobs();
  expect(warn).toHaveBeenCalled();
  expect(await visit()).toEqual(older);
});
