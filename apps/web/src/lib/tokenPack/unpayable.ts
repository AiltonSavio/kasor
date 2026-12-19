import type { Unpayable } from "./community";

const dollars = (n: number) => `$${Number.isInteger(n) ? n : n.toFixed(2)}`;

/** The owner's line about their token that cannot pay now, with since when in `timeZone` (the reader's own when unset). */
export function unpayableWords(token: string, { since, price, reason }: Unpayable, timeZone?: string) {
  const at = new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
    timeZone,
  }).format(since);
  return `Holders can't pay for the ${dollars(price)} Pack with ${token} since ${at}. ${reason} More USDC liquidity for it brings it back.`;
}
