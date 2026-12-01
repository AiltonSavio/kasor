import { isAddress } from "@solana/kit";
import type { Side } from "./borrow";
import { DEFAULT_MARKET, MARKET_KEYS, type MarketKey } from "./markets";
import { type SeatTarget, SPLIT_QUESTION_IDS } from "./packSplit/types";
import type { PmSide } from "./pm/market";
import { cardPath } from "./routes";

export type TicketSelection =
  | { tab: "perps"; market: MarketKey; side: Side }
  | { tab: "predictions"; market?: string; side?: PmSide }
  /** Ticket 77: a Pack Split seat paid for by the Loan. */
  | ({ tab: "seat" } & SeatTarget);

export const defaultPerps = { tab: "perps", market: DEFAULT_MARKET, side: "long" } as const;
export const defaultPredictions = { tab: "predictions" } as const;

export function parseTicketSelection(query: Pick<URLSearchParams, "get">): TicketSelection {
  const split = query.get("split");
  const answer = query.get("answer") ?? "";
  // only a whole answer index: a link without one never picks the first seat on the Player's behalf
  if (query.get("tab") === "seat" && /^[0-5]$/.test(answer)) {
    if (split && isAddress(split)) return { tab: "seat", split, answer: Number(answer) };
    const machine = query.get("machine");
    const question = SPLIT_QUESTION_IDS.find((id) => id === query.get("question"));
    if (machine && question) return { tab: "seat", machine, question, answer: Number(answer) };
  }
  const market = query.get("market");
  const side = query.get("side");
  if (query.get("tab") === "predictions") {
    return {
      tab: "predictions",
      market: market && isAddress(market) ? market : undefined,
      side: side === null ? undefined : side === "no" ? "no" : "yes",
    };
  }
  return {
    tab: "perps",
    market: MARKET_KEYS.find((key) => key === market) ?? DEFAULT_MARKET,
    side: side === "short" ? "short" : "long",
  };
}

export function ticketPath(card: string, choice: TicketSelection = defaultPerps) {
  const query = new URLSearchParams({ tab: choice.tab });
  if (choice.tab === "seat") {
    if ("split" in choice) query.set("split", choice.split);
    else {
      query.set("machine", choice.machine);
      query.set("question", choice.question);
    }
    query.set("answer", String(choice.answer));
    return `${cardPath(card)}/trade?${query}`;
  }
  if (choice.market) query.set("market", choice.market);
  if (choice.side) query.set("side", choice.side);
  return `${cardPath(card)}/trade?${query}`;
}
