import { expect, it, vi } from "vitest";
import { PROGRAM, poolAt } from "../src/lib/pm/market";
import { readPmPosition } from "../src/lib/pm/positionRead";

const unresolved = { title: "Test", winner: 0, ...poolAt(0.4, 100, 500, 1500) };
vi.mock("../src/lib/pm/client", () => ({ balance: async () => 1_000_000, readMarket: () => unresolved }));
vi.mock("../src/lib/pm/settings", () => ({
  marketClient: async () => ({
    fetchMarket: async () => ({ name: "Test", endTs: { toNumber: () => 2000 }, winningSide: 0 }),
  }),
}));

it("keeps the last quoted value while an ended market waits for its result", async () => {
  const position = { market: PROGRAM, owner: PROGRAM, side: "yes" as const };
  const last = await readPmPosition(position, 1500);
  expect(last.worth).toBeGreaterThan(0);
  for (const at of [2000, 2001]) {
    const waiting = await readPmPosition(position, at);
    expect(waiting.worth).toBeCloseTo(last.worth, -1);
    expect(waiting.winner).toBe(0);
  }
});
