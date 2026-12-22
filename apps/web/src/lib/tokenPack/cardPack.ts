import { pouchPriceFor } from "../pouches";
import type { PageAccent } from "../tokenAccent";

type Offered = { price: number; category: { id: string } };

/**
 * Each Pouch's hue by its price step, in OKLCH degrees: green, gold, copper, blue, violet and red. The red is set by its
 * lit flames, which are pink, so an orange logo goes to gold. The silver, black and rainbow Pouches match no colour.
 */
const POUCH_HUES: Readonly<Record<number, number>> = { 25: 160, 50: 90, 75: 40, 100: 262, 250: 305, 500: 5 };

/** A `#rrggbb` colour's hue in OKLCH degrees, where equal steps look equal. */
export function hueOf(color: string): number {
  const [r = 0, g = 0, b = 0] = [1, 3, 5].map((i) => {
    const c = Number.parseInt(color.slice(i, i + 2), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  const l = Math.cbrt(0.4122 * r + 0.5363 * g + 0.0515 * b);
  const m = Math.cbrt(0.2119 * r + 0.6807 * g + 0.1074 * b);
  const s = Math.cbrt(0.0883 * r + 0.2817 * g + 0.63 * b);
  const across = 1.978 * l - 2.4286 * m + 0.4506 * s;
  const up = 0.0259 * l + 0.7828 * m - 0.8087 * s;
  return ((Math.atan2(up, across) * 180) / Math.PI + 360) % 360;
}

/**
 * The Pack a community's card shows: a Pokémon Pack whenever the community offers one, in the Pouch nearest its logo's
 * colour. A logo with no colour of its own keeps the community's first Pack.
 */
export function cardPack<T extends Offered>(offered: readonly T[], logo: PageAccent): T | undefined {
  const pokemon = offered.filter((pack) => pack.category.id === "pokemon");
  const from = pokemon.length > 0 ? pokemon : offered;
  if (!logo.fromLogo) return from[0];
  const hue = hueOf(logo.accent);
  const away = (pack: T) => {
    const pouch = POUCH_HUES[pouchPriceFor(pack.price)];
    if (pouch === undefined) return Number.POSITIVE_INFINITY;
    const turn = Math.abs(pouch - hue);
    return Math.min(turn, 360 - turn);
  };
  return from.reduce<T | undefined>(
    (best, pack) => (best && away(best) <= away(pack) ? best : pack),
    undefined,
  );
}
