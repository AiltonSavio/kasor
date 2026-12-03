import { describe, expect, it } from "vitest";
import { settleRule } from "../src/settleRule";
import { type CaseObject, readCases } from "./cases";

const big = (o: CaseObject, key: string) => o[key] as bigint;

const cases = readCases("settle_rule");

describe("the Settle rule agrees with rules::check_caller_and_price on every shared case", () => {
  it.each(cases.map((c) => [c.name, c] as const))("%s", (_name, c) => {
    const g = c.given;
    const answer = settleRule({
      callerIsPlayer: g.callerIsPlayer as boolean,
      now: big(g, "now"),
      deadline: big(g, "deadline"),
      recoveryAt: big(g, "recoveryAt"),
      price: big(g, "price"),
      debt: big(g, "debt"),
      floor: big(g, "floor"),
    });
    expect(answer).toEqual(c.expect.ok === true ? { ok: true } : { ok: false, error: c.expect.error });
  });
});
