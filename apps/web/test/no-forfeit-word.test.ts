import { describe, expect, it } from "vitest";
import { type NotShown, wordHits } from "./helpers/source-words";

const WORD = /\bforfeit(ed|ing|s|ure)?\b/i;

const NOT_SHOWN: NotShown[] = [
  { remove: /"forfeited"/g, why: "the event kind read from the chain, compared with, never shown" },
  {
    remove: /"above-total-cap-forfeited-principal"/g,
    why: "a reason code of the Attestor, mapped to a sentence, never shown",
  },
];

describe("a Player never reads the word Forfeit", () => {
  it("appears in no line of the app's source outside comments", () => {
    expect(wordHits(WORD, NOT_SHOWN)).toEqual([]);
  });
});
