import { describe, expect, it } from "vitest";
import { parseCardImage } from "../src/lib/cards";
import { cardTextureSrc, isAllowedCardImage } from "../src/lib/rip3d/cardImage";

// The off-chain JSON of the real devnet Collector Crypt pNFT in programs/card_margin/tests/fixtures/pnft (read from its
// Metadata's URI on 2026-11-25).
const pnftJson = {
  name: "50",
  image: "https://arweave.net/ZoXaX9XOAKvuGoOorlkIoevyiWLTdURh24lWlhIizeY",
  properties: {
    files: [{ uri: "https://arweave.net/ZoXaX9XOAKvuGoOorlkIoevyiWLTdURh24lWlhIizeY", type: "image/jpeg" }],
  },
};

describe("a pNFT's image", () => {
  it("is read from its JSON like a Core Card's, from a host the app's image route serves", () => {
    const image = parseCardImage(pnftJson);
    expect(image).toBe(pnftJson.image);
    expect(isAllowedCardImage(image ?? "")).toBe(true);
  });

  it("goes to the rip's texture through the app's own route", () => {
    expect(cardTextureSrc(pnftJson.image)).toBe(`/api/card-image?url=${encodeURIComponent(pnftJson.image)}`);
  });
});
