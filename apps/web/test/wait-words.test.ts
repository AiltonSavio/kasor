import { describe, expect, it } from "vitest";
import { limitSentence, waitWords } from "../src/lib/waitWords";

describe("a wait in a Player's words", () => {
  it("counts seconds while short, one of them in the singular, and whole minutes from a minute and a half", () => {
    expect(waitWords(1)).toBe("1 second");
    expect(waitWords(0.2)).toBe("1 second");
    expect(waitWords(40)).toBe("40 seconds");
    expect(waitWords(89)).toBe("89 seconds");
    expect(waitWords(90)).toBe("2 minutes");
    expect(waitWords(600)).toBe("10 minutes");
  });

  it("makes the one sentence for a request limit, with or without the wait", () => {
    expect(limitSentence(540)).toBe("Too many requests. Please wait 9 minutes and try again.");
    expect(limitSentence(undefined)).toBe("Too many requests. Please wait a few minutes and try again.");
  });
});
