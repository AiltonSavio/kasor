/** The art for the prices that have it (`public/packs/`, from the pack art round); other prices get the CSS pack. */
const PACK_ART: Record<number, string> = {
  25: "/packs/pack-25.webp",
  50: "/packs/pack-50.webp",
  100: "/packs/pack-100.webp",
  250: "/packs/pack-250.webp",
  1000: "/packs/pack-1000.webp",
};

export const packArtFor = (price: number): string | undefined => PACK_ART[price];
