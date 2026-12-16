import { describe, expect, it } from "vitest";
import { wordHits } from "./helpers/source-words";

const OTTER = /otter/i;

describe("a Player never sees the made-up Glimmer Otter", () => {
  it("is named by no source outside the dev fixtures", () => {
    const hits = wordHits(OTTER, []).filter((hit) => !hit.startsWith("src/app/dev/"));
    expect(hits).toEqual([]);
  });
});
