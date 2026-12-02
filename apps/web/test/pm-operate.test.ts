import { describe, expect, it } from "vitest";
import { planCreate, planResolve, RESOLVE_MARGIN_SECS } from "../src/lib/pm/operate";
import { buildTitle, type Template } from "../src/lib/pm/rules";

const DAY = Date.UTC(2026, 11, 5) / 1000;
const count: Template = { kind: "count", day: "2026-12-05", threshold: 3000 };
const end = DAY + 86400;

describe("opening a market from a template", () => {
  it("lasts until the data is complete, and names the short title and category the Player sees", () => {
    const plan = planCreate(count, DAY + 2 * 3600, DAY + 2 * 3600);
    expect(plan).toEqual({
      title: buildTitle(count),
      durationSecs: 22 * 3600,
      short: "More than 3,000 packs today?",
      category: "packs",
    });
  });
  it("lasts 12 to 24 hours", () => {
    expect(planCreate(count, DAY, DAY).durationSecs).toBe(86400);
    expect(planCreate(count, DAY + 12 * 3600 - 60, DAY + 12 * 3600 - 60).durationSecs).toBe(12 * 3600 + 60);
    expect(() => planCreate(count, DAY - 1, DAY - 1)).toThrow(/12 to 24 hours/);
    expect(() => planCreate(count, DAY + 12 * 3600 - 59, DAY + 12 * 3600 - 59)).toThrow(/12 to 24 hours/);
    expect(() => planCreate(count, DAY + 86400, DAY + 86400)).toThrow(/12 to 24 hours/);
  });
  it("takes its length from the chain clock and refuses a laptop clock that disagrees with it", () => {
    expect(planCreate(count, DAY + 1000, DAY + 1030).durationSecs).toBe(86400 - 1000);
    expect(() => planCreate(count, DAY + 1000, DAY + 1100)).toThrow(/clock/);
  });
});

describe("opening a short QA market", () => {
  it("is allowed only for data that is already complete, and lasts the minutes asked", () => {
    expect(planCreate(count, end + 3600, end + 3600, { qaMinutes: 12 })).toEqual({
      title: buildTitle(count),
      durationSecs: 720,
      short: "More than 3,000 packs yesterday?",
      category: "packs",
    });
  });
  it("is refused for data still being written, or for under 10 minutes", () => {
    expect(() => planCreate(count, end - 1, end - 1, { qaMinutes: 12 })).toThrow(/already complete/);
    expect(() => planCreate(count, end + 1, end + 1, { qaMinutes: 9 })).toThrow(/10 minutes/);
  });
});

describe("resolving a market", () => {
  const market = { title: buildTitle(count), start: DAY - 6 * 3600, end, winner: 0 };
  const ready = end + RESOLVE_MARGIN_SECS;
  it("waits for the close and then for the finality margin", () => {
    expect(planResolve(market, end - 1).action).toBe("wait");
    expect(planResolve(market, ready - 1)).toEqual({ action: "wait", reason: expect.stringContaining("s") });
  });
  it("resolves a template market from its data once the margin has passed", () => {
    expect(planResolve(market, ready)).toEqual({ action: "resolve", template: count });
  });
  it("leaves a resolved market alone", () => {
    expect(planResolve({ ...market, winner: 1 }, ready + 10).action).toBe("skip");
  });
  it("waits, never refuses, when the market closed before its data was complete", () => {
    const early = { ...market, end: end - 3600 };
    expect(planResolve(early, end - 1).action).toBe("wait");
    expect(planResolve(early, end + RESOLVE_MARGIN_SECS - 1).action).toBe("wait");
    expect(planResolve(early, ready)).toEqual({ action: "resolve", template: count });
  });
  it("asks for a manual answer for a title no template wrote, and signs it only after the close", () => {
    const other = { ...market, title: "Will it rain?" };
    expect(planResolve(other, end + 10).action).toBe("manual");
    expect(planResolve(other, end - 1, "yes").action).toBe("wait");
    expect(planResolve(other, end, "yes")).toEqual({ action: "resolve-manual", answer: "yes" });
  });
  it("refuses a manual answer for a title a template wrote", () => {
    expect(planResolve(market, ready + 10, "no")).toEqual({
      action: "refuse",
      reason: expect.stringContaining("data"),
    });
  });

  it("plans the live devnet markets as template markets that resolve after the day's end plus the margin", () => {
    const day = Date.UTC(2026, 11, 2) / 1000;
    for (const title of [
      "Packs bought on 2026-12-01 UTC: more than 10000?",
      "Packs bought on 2026-12-01 UTC: more than 300?",
      "Pack sales on 2026-12-01 UTC above $12000?",
    ]) {
      const m = { title, end: day, winner: 0 };
      expect(planResolve(m, day + RESOLVE_MARGIN_SECS - 1).action).toBe("wait");
      expect(planResolve(m, day + RESOLVE_MARGIN_SECS).action).toBe("resolve");
    }
  });
});
