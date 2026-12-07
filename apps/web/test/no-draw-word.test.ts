import { describe, expect, it } from "vitest";
import { type NotShown, wordHits } from "./helpers/source-words";

const WORD = /\bdraw(n|s|ing)?\b/i;

const NOT_SHOWN: NotShown[] = [
  { remove: /"drawn"/g, why: "the Loan state read from the chain, compared with, never shown" },
  { remove: /\bconst drawn\b|\(!drawn\)/g, why: "a local name for that state" },
  {
    remove: /"loan-already-drawn"|"below-smallest-draw"|"draw-too-large"/g,
    why: "error codes of the Attestor's reply; the message beside each is what is shown",
  },
  { remove: /from "\.\.?\/draw"|import\("\.\.?\/draw"\)/g, why: "an import path" },
  {
    remove: /\bdraw: \{|outcome\.draw\b|\bconst draw\b|\bdraw \?/g,
    why: "a property of the service's reply and a local name",
  },
  {
    remove: /"draw-(attested|refused|unavailable|preflight-refused)"/g,
    why: "event names in the server's log, the same as the Attestor's own server writes; never sent to a browser",
  },
  { remove: /\bsignAndSendDraw\b/g, why: "an identifier" },
  { remove: /\bLoanState\.Drawn\b/g, why: "the program's state name" },
];

describe("a Player never reads the word Draw", () => {
  it("appears in no line of the app's source outside comments", () => {
    expect(wordHits(WORD, NOT_SHOWN)).toEqual([]);
  });
});
