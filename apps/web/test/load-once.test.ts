import { expect, it, vi } from "vitest";
import { loadOnce } from "../src/lib/loadOnce";

it("loads once and keeps it, but forgets a failed load so the next press tries again", async () => {
  const load = vi
    .fn<() => Promise<string>>()
    .mockRejectedValueOnce(new Error("chunk failed"))
    .mockResolvedValue("adapters");
  const get = loadOnce(load);
  await expect(get()).rejects.toThrow("chunk failed");
  expect(await get()).toBe("adapters");
  expect(await get()).toBe("adapters");
  expect(load).toHaveBeenCalledTimes(2);
});
