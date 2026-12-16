import { afterEach, expect, it, vi } from "vitest";
import { register } from "@/instrumentation";
import { startSplitRunner } from "@/server/packSplit/runtime";

vi.mock("@/server/purchases/runtime", () => ({ startPurchases: vi.fn() }));
vi.mock("@/server/referrals/runtime", () => ({ startReferrals: vi.fn() }));
vi.mock("@/server/packSplit/runtime", () => ({ startSplitRunner: vi.fn() }));

afterEach(() => {
  vi.unstubAllEnvs();
  vi.clearAllMocks();
});

it("starts the Pack Split runner when Next registers the Node server", async () => {
  vi.stubEnv("NEXT_RUNTIME", "nodejs");
  await register();
  expect(startSplitRunner).toHaveBeenCalledOnce();
});
