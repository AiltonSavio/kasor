import { describe, expect, it } from "vitest";
import { type NotShown, wordHits } from "./helpers/source-words";

const OTTER = /otter/i;

const NOT_SHOWN: NotShown[] = [
  { remove: /Fen Otters/g, why: "a made-up sports team in the predictions dev data, not a Card" },
];

describe("a Player never sees the made-up Glimmer Otter", () => {
  it("is named by no source outside the dev fixtures", () => {
    const hits = wordHits(OTTER, NOT_SHOWN).filter((hit) => !hit.startsWith("src/app/dev/"));
    expect(hits).toEqual([]);
  });
});
