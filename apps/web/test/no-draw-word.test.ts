import { describe, expect, it } from "vitest";
import { type NotShown, wordHits } from "./helpers/source-words";

// On screen the instruction `draw` is called Borrow. The program, the SDK and the code keep `draw`; a Player never reads
// the word. This reads the app's source with its comments removed and fails on "Draw", "draw", "drawn", "drawing" or
// "draws" as a whole word. Identifiers such as `drawRange` or `signAndSendDraw` are not whole words and pass; a bare
// identifier or a string compared with the chain must be listed below with the reason it is never shown.
const WORD = /\bdraw(n|s|ing)?\b/i;

/**
 * Pieces of a line that are never shown to a Player and are removed before the line is checked: the Loan's state value
 * from the chain, an error code, an import path, a property of the service's reply, local names. Each says why.
 */
const NOT_SHOWN: NotShown[] = [
  { remove: /"drawn"/g, why: "the Loan state read from the chain, compared with, never shown" },
  { remove: /\bconst drawn\b|\(!drawn\)/g, why: "a local name for that state" },
  {
    remove: /"loan-already-drawn"|"below-smallest-draw"|"draw-too-large"/g,
    why: "error codes of the Attestor's reply; the message beside each is what is shown",
  },
  { remove: /from "\.\/draw"/g, why: "an import path" },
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
