import { describe, expect, it } from "vitest";
import { type NotShown, wordHits } from "./helpers/source-words";

// On screen the exit after the Grace Period is "the Card becomes ours". The program, the SDK and the code keep `forfeit`;
// a Player never reads the word. Same rule as the words Draw and Reclaim.
const WORD = /\bforfeit(ed|ing|s|ure)?\b/i;

/** Pieces of a line never shown to a Player, removed before the line is checked. Each says why. */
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
