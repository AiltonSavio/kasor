import { describe, expect, it } from "vitest";
import {
  manualResolution,
  planCreate,
  planDaily,
  planEvent,
  planResolve,
  RESOLVE_MARGIN_SECS,
} from "../src/lib/pm/operate";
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

describe("planning the day's markets", () => {
  const day = (n: number, count: number, usd: number) => ({
    day: new Date((DAY - n * 86400) * 1000).toISOString().slice(0, 10),
    count,
    volumeUsd: usd,
  });
  const week = [day(1, 40, 1200), day(2, 60, 2000), day(3, 20, 800), day(4, 50, 1500)];
  it("opens both templates for today with the median of the recent days, rounded to two figures", () => {
    const plan = planDaily(DAY + 60, [], week);
    expect(plan.creates).toEqual([
      { kind: "volume", day: "2026-12-05", threshold: 1400 },
      { kind: "count", day: "2026-12-05", threshold: 45 },
    ]);
    expect(plan.skips).toEqual([]);
  });
  it("rounds a median to two significant figures and never below one", () => {
    expect(planDaily(DAY, [], [day(1, 1234, 98765)]).creates).toEqual([
      { kind: "volume", day: "2026-12-05", threshold: 99000 },
      { kind: "count", day: "2026-12-05", threshold: 1200 },
    ]);
  });
  it("falls back to fixed thresholds when no recent day sold anything", () => {
    expect(planDaily(DAY, [], []).creates.map((c) => c.threshold)).toEqual([100, 5]);
    expect(planDaily(DAY, [], [day(1, 0, 0), day(2, 0, 0)]).creates.map((c) => c.threshold)).toEqual([
      100, 5,
    ]);
  });
  it("opens only the template that has no market today, whatever its threshold", () => {
    const have = [buildTitle({ kind: "volume", day: "2026-12-05", threshold: 7 }), "Will it rain?"];
    const plan = planDaily(DAY + 100, have, week);
    expect(plan.creates.map((c) => c.kind)).toEqual(["count"]);
    expect(plan.skips).toEqual([expect.stringContaining("volume")]);
    expect(planDaily(DAY, [...have, buildTitle({ ...count, day: "2026-12-05" })], week).creates).toEqual([]);
  });
  it("opens nothing after the window closes, because a market lasts 12 to 24 hours", () => {
    const plan = planDaily(DAY + 12 * 3600 - 59, [], week);
    expect(plan.creates).toEqual([]);
    expect(plan.skips).toHaveLength(2);
    expect(planDaily(DAY + 12 * 3600 - 60, [], week).creates).toHaveLength(2);
  });
  it("names the UTC day of the chain clock", () => {
    expect(planDaily(DAY + 86399, [], week).creates).toEqual([]);
    expect(planDaily(DAY - 1, [], week).creates).toEqual([]);
  });
});

describe("opening a market on a dated event", () => {
  const OPEN = Date.UTC(2026, 11, 8) / 1000;
  const banlist = {
    question: "Will One Piece's banned or restricted list change before Dec 31?",
    until: "2026-12-31T00:00:00Z",
    short: "One Piece banlist changes by Dec 31?",
    rule: "Yes if Bandai announces a change to its official One Piece Card Game banned and restricted list before 2026-12-31 00:00 UTC. Otherwise No.",
    source: "Bandai's official One Piece Card Game banned and restricted list",
    url: "https://en.onepiece-cardgame.com/rules/restriction/",
  };
  it("lasts until the time asked, and prints the events table line for its address", () => {
    const plan = planEvent("devnet", banlist, OPEN, OPEN);
    expect(plan.title).toBe(banlist.question);
    expect(plan.durationSecs).toBe(23 * 86400);
    expect(plan.short).toBe("One Piece banlist changes by Dec 31?");
    expect(plan.category).toBe("events");
    expect(JSON.parse(`{${plan.tableLine("MARKET")}}`)).toEqual({
      MARKET: {
        short: banlist.short,
        rule: banlist.rule,
        source: banlist.source,
        url: banlist.url,
      },
    });
  });
  it("lasts 12 hours to 31 days, less the minute creation may take to land, as a template market does", () => {
    const late = Date.UTC(2026, 11, 30, 11, 59) / 1000;
    expect(planEvent("devnet", banlist, late, late).durationSecs).toBe(12 * 3600 + 60);
    expect(() => planEvent("devnet", banlist, late + 1, late + 1)).toThrow(/12 hours to 31 days/);
    expect(
      planEvent("devnet", banlist, Date.UTC(2026, 10, 30, 0, 1) / 1000, Date.UTC(2026, 10, 30, 0, 1) / 1000)
        .durationSecs,
    ).toBe(31 * 86400 - 60);
    expect(() =>
      planEvent(
        "devnet",
        banlist,
        Date.UTC(2026, 10, 30, 0, 0, 59) / 1000,
        Date.UTC(2026, 10, 30, 0, 0, 59) / 1000,
      ),
    ).toThrow(/12 hours to 31 days/);
  });
  it("needs a close time with its time zone, so the rule's hour is the market's", () => {
    expect(() => planEvent("devnet", { ...banlist, until: "2026-12-31T00:00:00" }, OPEN, OPEN)).toThrow(
      /time zone/,
    );
    expect(() => planEvent("devnet", { ...banlist, until: "Dec 31" }, OPEN, OPEN)).toThrow(/time zone/);
    expect(
      planEvent("devnet", { ...banlist, until: "2026-12-30T16:00:00-08:00" }, OPEN, OPEN).durationSecs,
    ).toBe(23 * 86400);
  });
  it.each([
    ["a question over 64 bytes", { question: `${"x".repeat(64)}?` }, /64 bytes/],
    [
      "a question a template would read",
      { question: "Packs bought on 2026-12-08 UTC: more than 300?" },
      /template/,
    ],
    ["a question the app never shows", { question: "Will the final end in a Draw?" }, /never shows/],
    ["a short title the app never shows", { short: "Ends in a Draw?" }, /never shows/],
    ["a rule the app never shows", { rule: "Yes if the final ends in a Draw. Otherwise No." }, /never shows/],
    ["a source the app never shows", { source: "The Draw page" }, /never shows/],
    ["a short title over 40 characters", { short: "x".repeat(41) }, /40 characters/],
    [
      "a source page that is not https",
      { url: "http://en.onepiece-cardgame.com/rules/restriction/" },
      /https/,
    ],
    ["no rule", { rule: " " }, /rule/],
  ])("refuses %s before anything is sent", (_name, change, error) => {
    expect(() => planEvent("devnet", { ...banlist, ...change }, OPEN, OPEN)).toThrow(error);
  });
  it("is for devnet only: mainnet shows no markets of Kasor's own", () => {
    expect(() => planEvent("mainnet", banlist, OPEN, OPEN)).toThrow(/devnet only/);
  });
  it("refuses a laptop clock that disagrees with the chain", () => {
    expect(() => planEvent("devnet", banlist, OPEN, OPEN + 100)).toThrow(/clock/);
  });
});

describe("answering a market by hand", () => {
  const evidence =
    "https://en.onepiece-cardgame.com/rules/restriction/ latest entry: effective from November 27, 2026, announced November 17";
  it("records the official page and what it shows, the line the JSON output keeps", () => {
    expect(manualResolution("no", evidence)).toEqual({
      answer: "no",
      lines: ["MANUAL answer given by the operator from the official page.", `Evidence: ${evidence}`],
    });
  });
  it.each([
    ["no evidence", undefined],
    ["a page with nothing said about it", "https://en.onepiece-cardgame.com/rules/restriction/"],
    ["words with no page", "the list did not change"],
  ])("refuses %s", (_name, given) => {
    expect(() => manualResolution("yes", given)).toThrow(/--evidence "<https url> <what it shows>"/);
  });
});
