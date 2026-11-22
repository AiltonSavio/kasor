import { describe, expect, it } from "vitest";
import { formatCountdown, reclaimOutcome, settleOutcome } from "../src/lib/live";
import { formatSigned } from "../src/lib/money";

describe("formatCountdown", () => {
  it("matches the K image: 2d 21h 14m", () => {
    expect(formatCountdown(2n * 86_400n + 21n * 3600n + 14n * 60n)).toBe("2d 21h 14m");
  });
  it("counts seconds in the last hour", () => {
    expect(formatCountdown(14n * 60n + 20n)).toBe("14m 20s");
    expect(formatCountdown(59n)).toBe("59s");
    expect(formatCountdown(3n * 3600n + 120n)).toBe("3h 02m");
  });
  it("says the Deadline passed at zero or below", () => {
    expect(formatCountdown(0n)).toBe("Deadline passed");
    expect(formatCountdown(-5n)).toBe("Deadline passed");
  });
});

describe("the exits, with the walk-through's numbers", () => {
  it("Reclaim after a $6.00 gain and a $0.30 fee: 'You keep Glimmer Otter and $5.70'", () => {
    const o = reclaimOutcome({ cardName: "Glimmer Otter", pnl: 6_000_000n, fee: 300_000n });
    expect(o.headline).toBe("Card returned");
    expect(o.line).toBe("You keep Glimmer Otter and $5.70");
  });
  it("Reclaim after a loss says what it cost, not a negative balance", () => {
    expect(reclaimOutcome({ cardName: "Brook", pnl: -2_000_000n, fee: 110_000n }).line).toBe(
      "You keep Brook. The trade and the fee cost $2.11",
    );
  });
  it("Give up the Card at $51 owing $30.30: 'You receive $20.70'", () => {
    expect(settleOutcome({ price: 51_000_000n, owed: 30_300_000n })).toMatchObject({
      headline: "Card sold",
      line: "You receive $20.70",
    });
  });
  it("a sale below the debt pays nothing, never a negative amount", () => {
    expect(settleOutcome({ price: 10_000_000n, owed: 11_110_000n }).receive).toBe(0n);
  });
});

describe("formatSigned", () => {
  it("always shows the sign", () => {
    expect(formatSigned(6_000_000n)).toBe("+$6.00");
    expect(formatSigned(-1_200_000n)).toBe("-$1.20");
    expect(formatSigned(0n)).toBe("+$0.00");
  });
});
