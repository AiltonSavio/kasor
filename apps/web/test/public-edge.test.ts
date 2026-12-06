import { expect, it, vi } from "vitest";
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
