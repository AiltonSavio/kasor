import { describe, expect, it } from "vitest";
import { cardFacts } from "../src/server/cardData";

describe("the card-data seam", () => {
  it("returns no facts until a source is chosen, never a placeholder number", async () => {
    expect(await cardFacts("8QLm4qMQzG9AnCVTMsyB7Mo3ixNfvYZ2Cmv3DRcryjfy")).toEqual([]);
  });
});
