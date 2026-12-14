type Pouch = { accent: string };
const POUCHES: Record<number, Pouch> = {
  25: { accent: "#5fae84" },
  50: { accent: "#d9a441" },
  75: { accent: "#e08566" },
  100: { accent: "#5b8fe0" },
  250: { accent: "#9a72d8" },
  500: { accent: "#d4505f" },
  1000: { accent: "#21c46e" },
  2500: { accent: "#e8c26a" },
  5000: { accent: "#efe0bc" },
};

export const POUCH_PRICES: readonly number[] = Object.keys(POUCHES)
  .map(Number)
  .sort((a, b) => a - b);

export const pouchPriceFor = (price: number): number =>
  [...POUCH_PRICES].reverse().find((p) => p <= price) ?? (POUCH_PRICES[0] as number);

export const pouchFor = (price: number): Pouch => POUCHES[pouchPriceFor(price)] as Pouch;
