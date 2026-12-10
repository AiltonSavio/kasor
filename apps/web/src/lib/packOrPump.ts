import type { BoardView } from "@/server/packOrPump/board";
import type { Band } from "@/server/packOrPump/rule";
import { type Pack, PICKER_PRICES } from "./packs";

export type { BoardView } from "@/server/packOrPump/board";
export type { PackSide } from "@/server/packOrPump/packSide";
export type { Band, Example } from "@/server/packOrPump/rule";
export { FLOOR_USD, HOLD_HOURS, VANISHED_BELOW_USD } from "@/server/packOrPump/rule";

/** Top to bottom, as the ledger draws them. */
export const BAND_ROWS: readonly Band[] = ["doubled", "aboutEven", "lostSome", "lostOverHalf"];

export const BAND_WORDS: Record<Band, string> = {
  doubled: "Doubled or more",
  aboutEven: "About even or up",
  lostSome: "Lost 10 to 50%",
  lostOverHalf: "Lost over half",
};

/** Dollars back on `price`: whole cents, and $0 for nothing. */
export function dollarsBack(ratio: number, price: number): string {
  const n = ratio * price;
  if (n < 0.005) return "$0";
  return `$${n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

/** A coin's result over its 72 hours: "−94%", "+101%", or "−100% · gone" when its token has no money left. */
export function coinResult(example: { ratio: number; vanished: boolean }): string {
  if (example.vanished) return "−100% · gone";
  const pct = Math.round((example.ratio - 1) * 100);
  return `${pct < 0 ? "−" : "+"}${Math.abs(pct).toLocaleString("en-US")}%`;
}

export const sharePct = (share: number) => `${Math.round(share * 100)}%`;

const DAY = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
export const dayOf = (sec: number) => DAY.format(new Date(sec * 1000));

/** The band with the most coins: the one the screen opens on. */
export function biggestBand(bands: Record<Band, number>): Band {
  return BAND_ROWS.reduce((best, b) => (bands[b] > bands[best] ? b : best), BAND_ROWS[0] as Band);
}

/**
 * The packs to compare: the pack the Player came from and others of its franchise at the picker's prices, the three
 * nearest its price, cheapest first.
 */
export function pickerPacks(all: readonly Pack[], current: Pack): Pack[] {
  const same = all.filter((p) => p.category.id === current.category.id && p.code !== current.code);
  const atPrice = PICKER_PRICES.flatMap((price) =>
    price === current.price ? [] : same.filter((p) => p.price === price).slice(0, 1),
  );
  const nearest = [current, ...atPrice]
    .sort((a, b) => Math.abs(a.price - current.price) - Math.abs(b.price - current.price))
    .slice(0, 3);
  return nearest.sort((a, b) => a.price - b.price);
}

/** The line on a pack's screen, when both sides can be told. */
export function packLine(
  view: BoardView | undefined,
  pack: Pick<Pack, "code" | "price">,
): string | undefined {
  if (!view || view.state === "unavailable") return undefined;
  const side = view.packs[pack.code];
  if (!side) return undefined;
  return `What $${pack.price} did: typically ${dollarsBack(side.typical, pack.price)} back in this pack, ${dollarsBack(view.coin.typical, pack.price)} in new coins`;
}
