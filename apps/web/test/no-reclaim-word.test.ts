import { describe, expect, it } from "vitest";
import { type NotShown, wordHits } from "./helpers/source-words";

const WORD = /\breclaim(ed|ing|s)?\b/i;

const NOT_SHOWN: NotShown[] = [
  {
    remove: /"reclaim"|"reclaimed"/g,
    why: "a local state name and the event kind read from the chain, compared with, never shown",
  },
  { remove: /\bconst reclaim\b|onClick=\{reclaim\}|\bonReclaim\b|=\{reclaim\}/g, why: "local names" },
  { remove: /\bRECLAIMED_EVENT_DISCRIMINATOR\b/g, why: "identifiers" },
];

describe("a Player never reads the word Reclaim", () => {
  it("appears in no line of the app's source outside comments", () => {
    expect(wordHits(WORD, NOT_SHOWN)).toEqual([]);
  });
});
