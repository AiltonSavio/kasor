/**
 * The pouches (`public/packs/`): round 19's engraved packs and ticket 72's $75 rose copper, $500 garnet, $1,000 emerald
 * and $5,000 ivory (the black and gold moved up to $2,500), so every listed price has its own. Each holds the ink its
 * lettering is set in (the engraving's own ink on the bright foils, a pale metal on the dark ones) and the accent that
 * lights it on the stage and tints its edge.
 */
export type Pouch = { src: string; ink: string; shadow: string; accent: string };

const ON_BRIGHT = "rgb(255 255 255 / 0.55)";
const ON_DARK = "rgb(7 9 12 / 0.8)";

const POUCHES: Record<number, Pouch> = {
  25: { src: "/packs/pack-25.webp", ink: "#1E4A34", shadow: ON_BRIGHT, accent: "#5fae84" },
  50: { src: "/packs/pack-50.webp", ink: "#3D220B", shadow: ON_BRIGHT, accent: "#d9a441" },
  75: { src: "/packs/pack-75.webp", ink: "#4A1A10", shadow: ON_BRIGHT, accent: "#e08566" },
  100: { src: "/packs/pack-100.webp", ink: "#182A60", shadow: ON_BRIGHT, accent: "#5b8fe0" },
  250: { src: "/packs/pack-250.webp", ink: "#F4EFE6", shadow: ON_DARK, accent: "#9a72d8" },
  500: { src: "/packs/pack-500.webp", ink: "#F2C9AE", shadow: ON_DARK, accent: "#d4505f" },
  1000: { src: "/packs/pack-1000.webp", ink: "#EAD27C", shadow: ON_DARK, accent: "#21c46e" },
  2500: { src: "/packs/pack-2500.webp", ink: "#E6C98A", shadow: ON_DARK, accent: "#e8c26a" },
  5000: { src: "/packs/pack-5000.webp", ink: "#5A3510", shadow: ON_BRIGHT, accent: "#efe0bc" },
};

/** Every price that has a pouch of its own, cheapest first. */
export const POUCH_PRICES: readonly number[] = Object.keys(POUCHES)
  .map(Number)
  .sort((a, b) => a - b);

/** The price whose pouch `price` wears: the nearest pouch price at or below it, and the cheapest below the cheapest. */
export const pouchPriceFor = (price: number): number =>
  [...POUCH_PRICES].reverse().find((p) => p <= price) ?? (POUCH_PRICES[0] as number);

/**
 * The pouch a price wears: its own, else the one of the nearest price at or below it (a new machine's price), and the
 * cheapest pouch below the cheapest price. No pack falls back to the CSS ticket; that stays only for an image that fails.
 */
export const pouchFor = (price: number): Pouch => POUCHES[pouchPriceFor(price)] as Pouch;
