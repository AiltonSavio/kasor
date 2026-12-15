import type { OwnedRow } from "../../src/lib/yoursSections";
import type { ShelfTokens } from "../../src/lib/yoursShelves";
import { DEV_SIGNATURE } from "./loan-worlds";

/** Carla's collection as the ticket's mockups draw it: three tokens, fixed prices and a fixed clock, for screenshots. */
export const PUNCH = "PunchFixtureMint11111111111111111111111111";
export const BONK = "BonkFixtureMint111111111111111111111111111";
export const WIF = "WifFixtureMint1111111111111111111111111111";

export const TOKEN_NOW = 1_800_000_000n;
const ends = (days: number, hours = 0, seconds = 0) =>
  new Date((Number(TOKEN_NOW) + days * 86_400 + hours * 3600 + seconds) * 1000);

export const TOKENS: ShelfTokens = {
  [PUNCH]: { name: "Punch", symbol: "PUNCH", image: "/dev/token-logos/blue.png", priceUsd: 0.003293 },
  [BONK]: { name: "Bonk", symbol: "BONK", image: "/dev/token-logos/orange.png", priceUsd: 0.000016 },
  [WIF]: { name: "WIF", symbol: "WIF", priceUsd: 0.011 },
};

const card = (
  id: string,
  name: string,
  grade: string,
  dollars: number,
  art: string,
  windowEndsAt: Date,
): OwnedRow => ({
  kind: "owned",
  card: `${id}${"1".repeat(43 - id.length)}`,
  name: `${name} ${grade}`,
  grade,
  value: BigInt(Math.round(dollars * 100)) * 10_000n,
  imageUrl: `/slab-${art}.webp`,
  windowEndsAt,
});

export const HERON = card("Heron", "Moss Heron", "PSA 10", 12.23, "heron", ends(29, 23, 60));

export const TWELVE: { row: OwnedRow; token: string }[] = [
  { row: HERON, token: PUNCH },
  { row: card("WhaleA", "Tidal Whale", "CGC 9.5", 48, "whale", ends(23, 16, 60)), token: PUNCH },
  { row: card("FoxA", "Cinder Fox", "PSA 8", 26.5, "fox", ends(18, 14, 60)), token: PUNCH },
  { row: card("BeetleA", "Lumen Beetle", "PSA 10", 18, "beetle", ends(14, 6, 60)), token: PUNCH },
  { row: card("Otter", "Glimmer Otter", "PSA 10", 226, "glimmer-otter", ends(0, 5, 42 * 60 + 4)), token: BONK },
  { row: card("BeetleB", "Lumen Beetle", "PSA 8", 8.75, "beetle", ends(21, 3, 60)), token: BONK },
  { row: card("WhaleB", "Tidal Whale", "PSA 10", 69.5, "whale", ends(11, 17, 60)), token: BONK },
  { row: card("HeronB", "Moss Heron", "PSA 8", 8, "heron", ends(2, 7, 60)), token: BONK },
  { row: card("FoxB", "Cinder Fox", "PSA 9", 36.2, "fox", ends(20, 4, 60)), token: WIF },
  { row: card("HeronC", "Moss Heron", "PSA 9", 11.25, "heron", ends(16, 1, 60)), token: WIF },
  { row: card("OtterB", "Glimmer Otter", "PSA 9", 96, "glimmer-otter", ends(8, 12, 60)), token: WIF },
  { row: card("WhaleC", "Tidal Whale", "CGC 8", 24.5, "whale", ends(-1)), token: WIF },
];

export const SOLD_FOX = {
  card: `SoldFox${"1".repeat(36)}`,
  name: "Cinder Fox PSA 9",
  imageUrl: "/slab-fox.webp",
  refund: "36200000",
  at: 0,
  signature: DEV_SIGNATURE,
};
