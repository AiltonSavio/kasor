import { afterEach, expect, it, vi } from "vitest";
import type { Pack } from "../src/lib/packs";

const list = vi.hoisted(() => ({ at: 0, packs: [] as Pack[] }));
vi.mock("@/server/packCatalogue", () => ({ catalogue: async () => list }));

const { GET } = await import("../src/app/api/packs/route");

afterEach(() => vi.restoreAllMocks());

const policyAt = async (ageMs: number) => {
  vi.spyOn(Date, "now").mockReturnValue(list.at + ageMs);
  return (await GET()).headers.get("cache-control");
};

it("shares a fresh list at the edge until it is due for a rebuild", async () => {
  expect(await policyAt(5000)).toBe("public, max-age=0, s-maxage=50, stale-while-revalidate=1");
});

it("keeps sharing a list that is due for a rebuild for a few seconds, so visitors are not sent past the edge while it rebuilds", async () => {
  expect(await policyAt(54_500)).toBe("public, max-age=0, s-maxage=5, stale-while-revalidate=1");
  expect(await policyAt(70_000)).toBe("public, max-age=0, s-maxage=5, stale-while-revalidate=1");
});
