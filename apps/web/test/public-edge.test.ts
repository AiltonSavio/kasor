import { afterEach, describe, expect, it, vi } from "vitest";
import { REFRESH_AT_HEADER } from "../src/server/publicCache";
import { fromEdge } from "../worker/publicCache";

it("shares a complete split origin answer on the second visit, and retries an incomplete response or a 503", async () => {
  const request = new Request("https://kasor.test/api/split/prices?machine=pokemon_25");
  let stored: Response | undefined;
  const cache: Pick<Cache, "match" | "put"> = {
    match: async () => stored?.clone(),
    put: async (_key, value) => {
      stored = value;
    },
  };
  const jobs: Promise<unknown>[] = [];
  const read = vi
    .fn(async () =>
      Response.json({ available: true, questions: [{ id: "tier" }, { id: "grade" }], stock: { tiers: [] } }),
    )
    .mockResolvedValueOnce(new Response(null, { status: 503, headers: { "cache-control": "no-store" } }))
    .mockResolvedValueOnce(Response.json({ available: true, questions: [] }));
  const visit = () => fromEdge(request, read, cache, (work) => jobs.push(work));
  expect((await visit()).headers.get("cache-control")).toBe("no-store");
  expect((await visit()).headers.get("cache-control")).toBe("no-store");
  expect(jobs).toHaveLength(0);
  expect((await visit()).headers.get("cache-control")).toContain("s-maxage=60");
  await Promise.all(jobs);
  expect((await visit()).status).toBe(200);
  expect(read).toHaveBeenCalledTimes(3);
});

it("retains the shared lifetime on a hit while requiring browsers to revalidate", async () => {
  const request = new Request("https://kasor.test/api/packs");
  const stored = Response.json(
    { packs: [] },
    {
      headers: {
        "cache-control": "public, max-age=14400, s-maxage=52, stale-while-revalidate=1",
        age: "8",
        "cf-cache-status": "HIT",
        "server-timing": "store;dur=180, worker;dur=210",
      },
    },
  );
  const read = vi.fn();
  const response = await fromEdge(request, read, { match: async () => stored, put: vi.fn() }, vi.fn());
  expect(response.headers.get("cache-control")).toBe(
    "public, max-age=0, s-maxage=52, stale-while-revalidate=1",
  );
  expect(response.headers.get("age")).toBe("8");
  expect(response.headers.get("cf-cache-status")).toBe("HIT");
  expect(response.headers.get("server-timing")).toBeNull();
  expect(await response.json()).toEqual({ packs: [] });
  expect(read).not.toHaveBeenCalled();
});

describe("a copy that names its refresh point", () => {
  const request = new Request("https://kasor.test/api/packs");
  const copy = (body: unknown, refreshAt: number) =>
    Response.json(body, {
      headers: {
        "cache-control": "public, max-age=0, s-maxage=50, stale-while-revalidate=1",
        [REFRESH_AT_HEADER]: String(refreshAt),
      },
    });
  function edge(first: Response) {
    let stored = first;
    const cache = {
      match: async () => stored.clone(),
      put: vi.fn(async (_key: RequestInfo | URL, value: Response) => {
        stored = value;
      }),
    };
    const jobs: Promise<unknown>[] = [];
    return {
      cache,
      jobs,
      visit: (read: () => Promise<Response>) => fromEdge(request, read, cache, (work) => jobs.push(work)),
    };
  }
  afterEach(() => vi.restoreAllMocks());

  it("answers the copy at once past its refresh point, then refreshes it from the server after the answer", async () => {
    vi.spyOn(Date, "now").mockReturnValue(40_000);
    const { cache, jobs, visit } = edge(copy({ packs: ["old"] }, 40_000));
    const read = vi.fn(async () => copy({ packs: ["new"] }, 80_000));
    const answer = await visit(read);
    expect(await answer.json()).toEqual({ packs: ["old"] });
    expect(read).not.toHaveBeenCalled();
    await Promise.all(jobs);
    expect(read).toHaveBeenCalledOnce();
    expect(await (await visit(read)).json()).toEqual({ packs: ["new"] });
    expect(cache.put).toHaveBeenCalledOnce();
  });

  it("leaves the copy alone before its refresh point", async () => {
    vi.spyOn(Date, "now").mockReturnValue(39_999);
    const { jobs, visit } = edge(copy({ packs: ["old"] }, 40_000));
    const read = vi.fn(async () => copy({ packs: ["new"] }, 80_000));
    await visit(read);
    expect(jobs).toHaveLength(0);
  });

  it("keeps the copy when the refresh is not shareable, or fails", async () => {
    vi.spyOn(Date, "now").mockReturnValue(45_000);
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const { cache, jobs, visit } = edge(copy({ packs: ["old"] }, 40_000));
    await visit(async () =>
      Response.json({ packs: [] }, { status: 503, headers: { "cache-control": "no-store" } }),
    );
    await visit(async () => {
      throw new Error("store unavailable");
    });
    await Promise.all(jobs);
    expect(cache.put).not.toHaveBeenCalled();
    expect(await (await visit(async () => copy({}, 0))).json()).toEqual({ packs: ["old"] });
  });
});
