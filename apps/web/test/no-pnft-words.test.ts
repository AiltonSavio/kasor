import { describe, expect, it } from "vitest";
import { type NotShown, wordHits } from "./helpers/source-words";

const WORD =
  /\b(pNFT|pNFTs|Metaplex|Core|Token Metadata|programmable|[Ll]ookup tables?|cc_buyback|[Rr]ent destinations?)\b/;

const NOT_SHOWN: NotShown[] = [
  {
    remove: /"PNFT_LOOKUP_TABLE is required when [^"]*"/g,
    why: "an operator's configuration error, written to the server log; the route answers a Player with its own sentence",
  },
];

describe("a Player never reads how a Card is held on chain", () => {
  it("appears in no line of the app's source outside comments", () => {
    expect(wordHits(WORD, NOT_SHOWN)).toEqual([]);
  });
});
