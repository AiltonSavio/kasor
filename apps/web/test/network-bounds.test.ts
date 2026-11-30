// Ticket 50 review: a cluster's declared Config must be one the program accepts (`update_config` refuses a setting past the
// hard bounds with SettingOutOfBounds), or the app would state terms no Config can have.
import { HARD_BOUNDS } from "@card-margin/sdk";
import { describe, expect, it } from "vitest";
import { NETWORKS } from "../src/lib/config";

const within = (limits: (typeof NETWORKS)[keyof typeof NETWORKS]["limits"]) => {
  expect(limits.maxDrawBps).toBeGreaterThan(0);
  expect(limits.maxDrawBps).toBeLessThanOrEqual(HARD_BOUNDS.maxDrawBps);
  expect(limits.feeBps).toBeLessThanOrEqual(HARD_BOUNDS.feeBps);
  expect(limits.maxLoan).toBeLessThanOrEqual(HARD_BOUNDS.maxLoan);
  expect(limits.maxOutstanding).toBeLessThanOrEqual(HARD_BOUNDS.maxOutstanding);
};

describe("each cluster's declared Config is within the program's hard bounds", () => {
  it("devnet", () => within(NETWORKS.devnet.limits));
  // Waits on ticket 38: main's program caps the share at 80% (HARD_MAX_DRAW_BPS = 8_000) and mainnet launches at 90%.
  // Ticket 38 raises the bound to 95%; when it lands this passes and `it.fails` turns red: make it a plain `it`.
  it.fails("mainnet (waits on ticket 38's 95% bound)", () => within(NETWORKS.mainnet.limits));
});
