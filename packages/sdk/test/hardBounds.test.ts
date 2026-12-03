import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { HARD_BOUNDS } from "../src/hardBounds";

const state = readFileSync(new URL("../../../programs/kasor/src/state.rs", import.meta.url), "utf8");
const USDC = 1_000_000n;
const rust = (name: string): bigint => {
  const m = new RegExp(`pub const ${name}: \\w+ = ([\\d_]+)( \\* USDC)?;`).exec(state);
  if (!m?.[1]) throw new Error(`${name} not found in state.rs`);
  const n = BigInt(m[1].replaceAll("_", ""));
  return m[2] ? n * USDC : n;
};

describe("the hard bounds are the program's", () => {
  it("max share, max fee, max debt share, max Loan and max outstanding match state.rs", () => {
    expect(BigInt(HARD_BOUNDS.maxDrawBps)).toBe(rust("HARD_MAX_DRAW_BPS"));
    expect(BigInt(HARD_BOUNDS.maxDebtBps)).toBe(rust("HARD_MAX_DEBT_BPS"));
    expect(BigInt(HARD_BOUNDS.feeBps)).toBe(rust("HARD_MAX_FEE_BPS"));
    expect(HARD_BOUNDS.maxLoan).toBe(rust("HARD_MAX_LOAN"));
    expect(HARD_BOUNDS.maxOutstanding).toBe(rust("HARD_MAX_OUTSTANDING"));
  });
});
