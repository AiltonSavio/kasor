import { describe, expect, it } from "vitest";
import { formatCountdown } from "../src/lib/live";
import { formatSigned } from "../src/lib/money";
import { saleProceeds } from "../src/lib/saleSplit";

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
  it("Give up the Card at $51 owing $30.30 leaves $20.70; a sale below the debt leaves nothing, never a negative amount", () => {
    expect(saleProceeds(51_000_000n, 30_300_000n)).toEqual({
      price: 51_000_000n,
      repaid: 30_300_000n,
      received: 20_700_000n,
    });
    expect(saleProceeds(10_000_000n, 11_110_000n)).toEqual({
      price: 10_000_000n,
      repaid: 10_000_000n,
      received: 0n,
    });
  });
});

describe("formatSigned", () => {
  it("always shows the sign", () => {
    expect(formatSigned(6_000_000n)).toBe("+$6.00");
    expect(formatSigned(-1_200_000n)).toBe("-$1.20");
    expect(formatSigned(0n)).toBe("+$0.00");
  });
});
