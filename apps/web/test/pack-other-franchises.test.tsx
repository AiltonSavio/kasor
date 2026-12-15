// A pack whose stock is not all its franchise says what else it gives, on What's inside (the first screen and the
// pack's own page): a Player paying $250 for a One Piece pack that gives a Pokémon Card about 1 pull in 16 is told so.
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { WhatsInside } from "../src/components/WhatsInside";
import { candidates, MIXED, type MixShare, type Pack, parseMachines } from "../src/lib/packs";
import machines from "./fixtures/pack-core-machines-devnet.json";

const highSeas = candidates(parseMachines(machines)).find((p) => p.code === "onepiece_250");
if (!highSeas) throw new Error("fixture");
const words = (pack: Pack) =>
  renderToStaticMarkup(<WhatsInside pack={pack} />)
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
const withMix = (mix: MixShare[]): Pack => ({ ...highSeas, mix });

describe("what else a pack gives", () => {
  it("One Piece High Seas at 93.7% One Piece: about 1 pull in 16 is a Pokémon Card", () => {
    const text = words(
      withMix([
        { id: "onepiece", label: "One Piece", share: 0.937 },
        { id: "pokemon", label: "Pokémon", share: 0.063 },
      ]),
    );
    expect(text).toContain("About 1 pull in 16 is a Pokémon Card");
  });

  it("says nothing when the franchise rounds to every pull (99.7%), or when the pack has no reading", () => {
    const nearlyAll = words(
      withMix([
        { id: "onepiece", label: "One Piece", share: 0.997 },
        { id: "pokemon", label: "Pokémon", share: 0.003 },
      ]),
    );
    expect(nearlyAll).not.toMatch(/pull in/);
    expect(words(highSeas)).not.toMatch(/pull in/);
  });

  it("pairs the two extra franchises in one row on both Pack screens", () => {
    const pack = withMix([
      { id: "onepiece", label: "One Piece", share: 0.9 },
      { id: "pokemon", label: "Pokémon", share: 0.08 },
      { id: "lorcana", label: "Lorcana", share: 0.02 },
    ]);
    for (const detail of [true, false]) {
      const html = renderToStaticMarkup(<WhatsInside pack={pack} detail={detail} />);
      expect(html).toMatch(
        /pack-mix"><span>About 1 pull in 13 is a Pokémon Card\.<\/span><span>About 1 pull in 50 is a Lorcana Card\.<\/span>/,
      );
    }
  });

  it("names each other franchise that gives at least 1 pull in 200", () => {
    const text = words(
      withMix([
        { id: "onepiece", label: "One Piece", share: 0.9 },
        { id: "pokemon", label: "Pokémon", share: 0.08 },
        { id: "lorcana", label: "Lorcana", share: 0.018 },
        { id: "riftbound", label: "Riftbound", share: 0.002 },
      ]),
    );
    expect(text).toContain("About 1 pull in 13 is a Pokémon Card");
    expect(text).toContain("About 1 pull in 56 is a Lorcana Card");
    expect(text).not.toContain("Riftbound");
  });

  it("a pack renamed Mixed names what it gives besides its own franchise, not the franchise itself", () => {
    const text = words({
      ...withMix([
        { id: "onepiece", label: "One Piece", share: 0.87 },
        { id: "pokemon", label: "Pokémon", share: 0.13 },
      ]),
      category: MIXED,
      name: "Mixed Treasure Chest",
    });
    expect(text).toContain("About 1 pull in 8 is a Pokémon Card");
    expect(text).not.toContain("One Piece Card");
  });

  it("says a One Piece Card, and an Anime Card", () => {
    const pokemonPack = {
      ...highSeas,
      code: "pokemon_250",
      category: { ...highSeas.category, id: "pokemon" },
    };
    const text = words({
      ...pokemonPack,
      mix: [
        { id: "pokemon", label: "Pokémon", share: 0.9 },
        { id: "onepiece", label: "One Piece", share: 0.06 },
        { id: "anime", label: "Anime", share: 0.04 },
      ],
    });
    expect(text).toContain("About 1 pull in 17 is a One Piece Card");
    expect(text).toContain("About 1 pull in 25 is an Anime Card");
  });
});
