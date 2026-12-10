import { isAddress } from "@solana/kit";
import type { Side } from "./borrow";
import { DEFAULT_MARKET, MARKET_KEYS, type MarketKey } from "./markets";
import { type SeatTarget, SPLIT_QUESTION_IDS } from "./packSplit/types";
import type { PmSide } from "./pm/market";
import { cardPath } from "./routes";

export type TicketSelection =
  | { tab: "perps"; market: MarketKey; side: Side }
  | { tab: "predictions"; market?: string; side?: PmSide }
  | { tab: "rip"; pack?: string }
  | ({ tab: "seat" } & SeatTarget);

export const defaultPerps = { tab: "perps", market: DEFAULT_MARKET, side: "long" } as const;
export const defaultPredictions = { tab: "predictions" } as const;
export const defaultRip = { tab: "rip" } as const;

const PACK_CODE = /^[a-z0-9_]{1,40}$/;

export function parseTicketSelection(query: Pick<URLSearchParams, "get">): TicketSelection {
  const split = query.get("split");
  const answer = query.get("answer") ?? "";
  if (query.get("tab") === "seat" && /^[0-5]$/.test(answer)) {
    if (split && isAddress(split)) return { tab: "seat", split, answer: Number(answer) };
    const machine = query.get("machine");
    const question = SPLIT_QUESTION_IDS.find((id) => id === query.get("question"));
    const label = query.get("label");
    if (machine && question)
      return { tab: "seat", machine, question, answer: Number(answer), ...(label === null ? {} : { label }) };
  }
  if (query.get("tab") === "rip") {
    const pack = query.get("pack");
    return pack && PACK_CODE.test(pack) ? { tab: "rip", pack } : { tab: "rip" };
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
      if (choice.label !== undefined) query.set("label", choice.label);
    }
    query.set("answer", String(choice.answer));
    return `${cardPath(card)}/trade?${query}`;
  }
  if (choice.tab === "rip") {
    if (choice.pack) query.set("pack", choice.pack);
    return `${cardPath(card)}/trade?${query}`;
  }
  if (choice.market) query.set("market", choice.market);
  if (choice.side) query.set("side", choice.side);
  return `${cardPath(card)}/trade?${query}`;
}
