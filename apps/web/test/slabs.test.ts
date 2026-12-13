import { expect, it } from "vitest";
import type { Pack } from "@/lib/packs";
import { seededRandom, slabPacks, slabPhotos } from "@/lib/tokenPack/slabs";

const pack = (code: string, franchise: string) => ({ code, category: { id: franchise } }) as unknown as Pack;
const PACKS = ["pokemon", "onepiece", "baseball", "basketball", "football", "riftbound"].flatMap((f) => [
  pack(`${f}_25`, f),
  pack(`${f}_50`, f),
  pack(`${f}_100`, f),
]);
const franchiseOf = (code: string) => code.split("_")[0];

it("draws four Packs, each from a different franchise", () => {
  for (let visit = 0; visit < 50; visit++) {
    const codes = slabPacks(PACKS, seededRandom(visit / 50));
    expect(codes).toHaveLength(4);
    expect(new Set(codes.map(franchiseOf)).size).toBe(4);
  }
});

it("draws the same Packs and photos for one visit's seed, and others on other visits", () => {
  expect(slabPacks(PACKS, seededRandom(0.31))).toEqual(slabPacks(PACKS, seededRandom(0.31)));
  const visits = new Set(
    Array.from({ length: 20 }, (_, i) => slabPacks(PACKS, seededRandom((i + 0.5) / 20)).join()),
  );
  expect(visits.size).toBeGreaterThan(10);
  const photos = [
    ["a1", "a2", "a3"],
    ["b1", "b2", "b3"],
  ];
  const seen = new Set(Array.from({ length: 20 }, (_, i) => slabPhotos(photos, seededRandom(i / 20)).join()));
  expect(seen.size).toBeGreaterThan(3);
});

it("shows fewer when the catalogue has fewer franchises, and nothing for a Pack with no photo", () => {
  expect(slabPacks([pack("pokemon_25", "pokemon")], seededRandom(0.2))).toEqual(["pokemon_25"]);
  expect(slabPacks([], seededRandom(0.2))).toEqual([]);
  expect(slabPhotos([[], ["only"]], seededRandom(0.9))).toEqual(["only"]);
});
