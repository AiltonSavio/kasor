import { describe, expect, it } from "vitest";
import { buildTitle, closesAt, parseTitle, ruleFor, type Template } from "../src/lib/pm/rules";

const volume: Template = { kind: "volume", day: "2026-12-05", threshold: 250000 };
const count: Template = { kind: "count", day: "2026-12-05", threshold: 3000 };
const sol: Template = { kind: "sol", at: Date.UTC(2026, 11, 6, 16, 0) / 1000, strike: 14235 };

describe("market templates", () => {
  it("writes a title from the parameters", () => {
    expect(buildTitle(volume)).toBe("Pack sales on 2026-12-05 UTC above $250000?");
    expect(buildTitle(count)).toBe("Packs bought on 2026-12-05 UTC: more than 3000?");
    expect(buildTitle(sol)).toBe("SOL above $142.35 on 2026-12-06 at 16:00 UTC?");
  });

  it("reads a title back into the same parameters", () => {
    for (const t of [volume, count, sol]) expect(parseTitle(buildTitle(t))).toEqual(t);
  });

  it("knows nothing about a title no template wrote", () => {
    for (const title of [
      "Will the first finalized slot after close be even?",
      "Pack sales on 2026-02-31 UTC above $250000?",
      "Pack sales on 2026-12-05 UTC above $0250000?",
      "Pack sales on 2026-12-05 UTC above $0?",
      "Packs bought on 2026-12-05 UTC: more than 3000? ",
      "SOL above $142.3 on 2026-12-06 at 16:00 UTC?",
      "SOL above $142.35 on 2026-12-06 at 25:00 UTC?",
      "",
    ])
      expect(parseTitle(title), title).toBeUndefined();
  });

  it("keeps even the largest parameters within the 64 bytes a market name holds", () => {
    const max = Number.MAX_SAFE_INTEGER;
    for (const t of [
      { kind: "volume", day: "2026-12-05", threshold: max },
      { kind: "count", day: "2026-12-05", threshold: max },
      { kind: "sol", at: Date.UTC(2026, 11, 6, 16, 0) / 1000, strike: max },
    ] as const)
      expect(Buffer.byteLength(buildTitle(t))).toBeLessThanOrEqual(64);
  });

  it("refuses parameters that cannot make a market", () => {
    expect(() => buildTitle({ ...volume, threshold: 0 })).toThrow();
    expect(() => buildTitle({ ...count, threshold: 1.5 })).toThrow();
    expect(() => buildTitle({ ...volume, day: "2026-13-01" })).toThrow();
    expect(() => buildTitle({ ...sol, strike: 0 })).toThrow();
    expect(() => buildTitle({ ...sol, at: sol.at + 30 })).toThrow(/minute/);
  });

  it("closes a day market at the end of its UTC day and a price market at its time", () => {
    expect(closesAt(volume)).toBe(Date.UTC(2026, 11, 6) / 1000);
    expect(closesAt(count)).toBe(Date.UTC(2026, 11, 6) / 1000);
    expect(closesAt(sol)).toBe(sol.at);
  });

  it("gives the rule, its data source and a link to check it", () => {
    const rule = ruleFor(buildTitle(volume), "mainnet");
    expect(rule?.text).toBe(
      "Yes if more than $250,000 in USDC is paid for packs on 2026-12-05 (00:00 to 24:00 UTC). Otherwise No.",
    );
    expect(rule?.source).toContain("D9CEogjHA6CpS12F8St9zpSco7pQKJB5uR1RqDsuzQZk");
    // the one UTC day (1796428800 to 1796515200) of USDC transfers into the account
    expect(rule?.verifyUrl).toBe(
      "https://solscan.io/account/D9CEogjHA6CpS12F8St9zpSco7pQKJB5uR1RqDsuzQZk?activity_type=ACTIVITY_SPL_TRANSFER&token_address=EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v&exclude_amount_zero=true&remove_spam=false&block_time%5B%5D=1796428800&block_time%5B%5D=1796515200#transfers",
    );
    expect(ruleFor(buildTitle(count), "devnet")?.verifyUrl).toContain(
      "https://solscan.io/account/9ZSgA3PMjeAU8K6CWzgJ8oDnhZwwSgHZu6KP3X95t7Jq?",
    );
    expect(ruleFor(buildTitle(count), "devnet")?.verifyUrl).toContain("cluster=devnet");
    expect(rule?.text.endsWith(".")).toBe(true);
    expect(rule?.source.endsWith(".")).toBe(false);
    expect(ruleFor(buildTitle(sol), "mainnet")?.text).toBe(
      "Yes if the SOL price is above $142.35 at 2026-12-06 16:00 UTC. Otherwise No.",
    );
    expect(ruleFor(buildTitle(sol), "mainnet")?.verifyUrl).toContain("pyth.network");
    expect(ruleFor("Will it rain?", "devnet")).toBeUndefined();
  });

  it("never shows a Player a word the app keeps back", async () => {
    const { showsNeverShown } = await import("../src/lib/playerWords");
    for (const t of [volume, count, sol]) {
      const rule = ruleFor(buildTitle(t), "mainnet");
      expect(showsNeverShown(`${buildTitle(t)} ${rule?.text} ${rule?.source}`)).toBe(false);
    }
  });
});
