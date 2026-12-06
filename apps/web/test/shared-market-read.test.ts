import { expect, it, vi } from "vitest";
import { marketAnswers } from "../worker/marketAnswers";

it("shares one chain read, spends only the remaining five seconds and retries an error", async () => {
  let now = 1000;
  const read = vi.fn(async () => Response.json({ chance: 0.4 }));
  const answer = marketAnswers(() => now);
  await Promise.all([answer(read), answer(read)]);
  now = 4000;
  expect((await answer(read)).headers.get("cache-control")).toContain("s-maxage=2");
  expect(read).toHaveBeenCalledTimes(1);
  now = 6000;
  read.mockResolvedValueOnce(new Response(null, { status: 503 }));
  expect((await answer(read)).headers.get("cache-control")).toBe("no-store");
  expect((await answer(read)).status).toBe(200);
  expect(read).toHaveBeenCalledTimes(3);
});
