import { HARD_BOUNDS } from "@kasor/sdk";
import { describe, expect, it } from "vitest";
import { NETWORKS } from "../src/lib/config";

const within = (limits: (typeof NETWORKS)[keyof typeof NETWORKS]["limits"]) => {
  expect(limits.maxDrawBps).toBeGreaterThan(0);
  expect(limits.maxDrawBps).toBeLessThanOrEqual(HARD_BOUNDS.maxDrawBps);
  expect(limits.feeBps).toBeLessThanOrEqual(HARD_BOUNDS.feeBps);
  expect(limits.maxDrawBps * (10_000 + limits.feeBps)).toBeLessThanOrEqual(HARD_BOUNDS.maxDebtBps * 10_000);
  expect(limits.maxLoan).toBeLessThanOrEqual(HARD_BOUNDS.maxLoan);
  expect(limits.maxOutstanding).toBeLessThanOrEqual(HARD_BOUNDS.maxOutstanding);
};

describe("each cluster's declared Config is within the program's hard bounds", () => {
  it("devnet", () => within(NETWORKS.devnet.limits));
  it("mainnet", () => within(NETWORKS.mainnet.limits));
});
