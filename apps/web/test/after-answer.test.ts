import { expect, it, vi } from "vitest";
import { afterAnswer } from "../worker/afterAnswer";

it("starts the work only after the request's answer has been handed back, and keeps the request alive for it", async () => {
  const kept: Promise<unknown>[] = [];
  const job = vi.fn(async () => undefined);
  const handler = async () => {
    afterAnswer((work) => kept.push(work))(job);
    await Promise.resolve();
    return "answer";
  };
  expect(await handler()).toBe("answer");
  expect(job).not.toHaveBeenCalled();
  expect(kept).toHaveLength(1);
  await kept[0];
  expect(job).toHaveBeenCalledOnce();
});
