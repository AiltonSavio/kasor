import { describe, expect, it } from "vitest";
import { becomesOursAt, formatDay, ruleSentence } from "../src/lib/becomesOurs";

const DAY = 86_400n;
const HOUR = 3_600n;

describe("when the Card becomes ours", () => {
  const drawnAt = 1_800_000_000n;

  it("is seven days after the window's end when that is later than 72 hours after the Draw", () => {
    const windowEnd = drawnAt + 70n * HOUR;
    expect(becomesOursAt(windowEnd + 5n * HOUR, drawnAt)).toBe(windowEnd + 5n * HOUR + 7n * DAY);
  });

  it("is seven days after 72 hours past the Draw when the window ends earlier", () => {
    expect(becomesOursAt(drawnAt + 10n * HOUR, drawnAt)).toBe(drawnAt + 3n * DAY + 7n * DAY);
  });

  it("changes at the exact second the later of the two changes", () => {
    const standardEnd = drawnAt + 72n * HOUR;
    expect(becomesOursAt(standardEnd, drawnAt)).toBe(standardEnd + 7n * DAY);
    expect(becomesOursAt(standardEnd - 1n, drawnAt)).toBe(standardEnd + 7n * DAY);
    expect(becomesOursAt(standardEnd + 1n, drawnAt)).toBe(standardEnd + 1n + 7n * DAY);
  });

  it("refuses a time that does not fit a signed 64-bit integer, as the program does", () => {
    expect(() => becomesOursAt(2n ** 63n - 1n, drawnAt)).toThrow();
  });

  it("is told to the Player as a day, in both halves of the rule", () => {
    const text = ruleSentence({
      sellsFor: "$51",
      receiveAfter: "$30.30",
      becomesOurs: 1_800_000_000n + 10n * DAY,
    });
    expect(text).toMatch(/At the Deadline the Card is sold back to Collector Crypt for \$51/);
    expect(text).toMatch(/receive what is left after \$30\.30/);
    expect(text).toMatch(/the Card becomes ours on [A-Z][a-z]{2} \d{1,2} [A-Z][a-z]{2}\./);
    expect(text).not.toMatch(/forfeit|draw|reclaim/i);
    expect(formatDay(1_800_000_000n)).toMatch(/^[A-Z][a-z]{2} \d{1,2} [A-Z][a-z]{2}$/);
  });
});
