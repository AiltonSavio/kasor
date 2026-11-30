// Ticket 50 review: a cluster's declared Config must be one the program accepts (`update_config` refuses a setting past the
// hard bounds with SettingOutOfBounds), or the app would state terms no Config can have.
import { HARD_BOUNDS } from "@card-margin/sdk";
import { describe, expect, it } from "vitest";
import { NETWORKS } from "../src/lib/config";

const within = (limits: (typeof NETWORKS)[keyof typeof NETWORKS]["limits"]) => {
  expect(limits.maxDrawBps).toBeGreaterThan(0);
  expect(limits.maxDrawBps).toBeLessThanOrEqual(HARD_BOUNDS.maxDrawBps);
  expect(limits.feeBps).toBeLessThanOrEqual(HARD_BOUNDS.feeBps);
  // the share with its fee on top: what a full Loan owes, as a share of the Buyback Price
  expect(limits.maxDrawBps * (10_000 + limits.feeBps)).toBeLessThanOrEqual(HARD_BOUNDS.maxDebtBps * 10_000);
  expect(limits.maxLoan).toBeLessThanOrEqual(HARD_BOUNDS.maxLoan);
  expect(limits.maxOutstanding).toBeLessThanOrEqual(HARD_BOUNDS.maxOutstanding);
};

describe("each cluster's declared Config is within the program's hard bounds", () => {
  it("devnet", () => within(NETWORKS.devnet.limits));
  it("mainnet", () => within(NETWORKS.mainnet.limits));
});
