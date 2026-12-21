import { describe, expect, it } from "vitest";
import { GOLD, type PageAccent } from "../src/lib/tokenAccent";
import { cardPack } from "../src/lib/tokenPack/cardPack";

const pack = (id: string, price: number) => ({ code: `${id}_${price}`, price, category: { id } });
const POKEMON = [25, 50, 100, 250, 500, 1000, 2500, 5000].map((price) => pack("pokemon", price));
const ONE_PIECE = [25, 50, 100, 500].map((price) => pack("onepiece", price));
const logo = (accent: string): PageAccent => ({ ...GOLD, accent, fromLogo: true });
const BONK = logo("#ee6d02");
const PUNCH = logo("#2966eb");
const MEW = logo("#ea6663");
const PENGU = logo("#a7d2f3");

describe("the Pack a community's card shows", () => {
  it("is the Pokémon Pack in the Pouch nearest the token's logo", () => {
    const all = [...ONE_PIECE, ...POKEMON];
    expect(cardPack(all, BONK)?.code).toBe("pokemon_50");
    expect(cardPack(all, PUNCH)?.code).toBe("pokemon_100");
    expect(cardPack(all, PENGU)?.code).toBe("pokemon_100");
    expect(cardPack(all, MEW)?.code).toBe("pokemon_500");
  });

  it("stays a Pokémon Pack when another category's Pouch is nearer", () => {
    expect(cardPack([pack("onepiece", 100), pack("pokemon", 25)], PUNCH)?.code).toBe("pokemon_25");
  });

  it("is the nearest of the community's own Packs when it offers no Pokémon", () => {
    expect(cardPack(ONE_PIECE, MEW)?.code).toBe("onepiece_500");
  });

  it("matches a price between two steps by the Pouch it is drawn in", () => {
    expect(cardPack([pack("pokemon", 25), pack("pokemon", 151)], PUNCH)?.code).toBe("pokemon_151");
  });

  it("is the first Pack for a logo with no colour, and for Pouches that match none", () => {
    expect(cardPack(POKEMON, GOLD)?.code).toBe("pokemon_25");
    expect(cardPack([pack("pokemon", 1000), pack("pokemon", 5000)], BONK)?.code).toBe("pokemon_1000");
  });

  it("is nothing for a community with no Packs", () => {
    expect(cardPack([], BONK)).toBeUndefined();
  });
});
