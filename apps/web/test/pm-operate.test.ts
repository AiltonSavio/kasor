import { describe, expect, it } from "vitest";
import { planCreate, planResolve } from "../src/lib/pm/operate";
import { buildTitle, type Template } from "../src/lib/pm/rules";

const DAY = Date.UTC(2026, 11, 5) / 1000;
const count: Template = { kind: "count", day: "2026-12-05", threshold: 3000 };
const end = DAY + 86400;

describe("opening a market from a template", () => {
  it("lasts until the data is complete", () => {
    const plan = planCreate(count, DAY - 6 * 3600);
    expect(plan).toEqual({ title: buildTitle(count), durationSecs: 30 * 3600 });
  });
  it("refuses a close the program would not take", () => {
    expect(() => planCreate(count, DAY - 6 * 3600 + 20 * 3600 + 1)).toThrow(/12 to 48 hours/);
    expect(() => planCreate(count, DAY - 49 * 3600)).toThrow(/12 to 48 hours/);
    expect(() => planCreate(count, DAY + 86400)).toThrow(/12 to 48 hours/);
  });
});

describe("opening a short QA market", () => {
  it("is allowed only for data that is already complete, and lasts the minutes asked", () => {
    expect(planCreate(count, end + 3600, { qaMinutes: 12 })).toEqual({
      title: buildTitle(count),
      durationSecs: 720,
    });
  });
  it("is refused for data still being written, or for under 10 minutes", () => {
    expect(() => planCreate(count, end - 1, { qaMinutes: 12 })).toThrow(/already complete/);
    expect(() => planCreate(count, end + 1, { qaMinutes: 9 })).toThrow(/10 minutes/);
  });
});

describe("settling a market", () => {
  const market = { title: buildTitle(count), start: DAY - 6 * 3600, end, winner: 0 };
  it("waits for the close", () => {
    expect(planResolve(market, end - 1)).toEqual({
      action: "wait",
      reason: expect.stringContaining("closes"),
    });
  });
  it("resolves a template market from its data once it has closed", () => {
    expect(planResolve(market, end)).toEqual({ action: "resolve", template: count });
  });
  it("leaves a settled market alone", () => {
    expect(planResolve({ ...market, winner: 1 }, end + 10).action).toBe("skip");
  });
  it("leaves a market no template wrote to a manual answer", () => {
    expect(planResolve({ ...market, title: "Will it rain?" }, end + 10).action).toBe("manual");
  });
  it("refuses a market that closes before its data is complete", () => {
    expect(planResolve({ ...market, end: end - 3600 }, end + 10).action).toBe("refuse");
  });
});
