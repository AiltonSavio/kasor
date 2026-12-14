import { describe, expect, it } from "vitest";
import { type NotShown, wordHits } from "./helpers/source-words";

/** The vault's company as words. Identifiers (`collectorCrypt`, `COLLECTOR_CRYPT_TREE`) and its hosts are never shown. */
const NAME = /collector\s+crypt/i;

const NOT_SHOWN: NotShown[] = [
  {
    remove: /\.replace\(\/Collector Crypt('s)?\/g,/g,
    why: "the checkout window's filter that takes the name out of an outside service's message",
  },
];

describe("the app never names the vault's company", () => {
  it("appears in no line of the app's source outside comments", () => {
    expect(wordHits(NAME, NOT_SHOWN)).toEqual([]);
  });
});
