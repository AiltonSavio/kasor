import { feedText } from "../playerWords";

export type OrderStatus = "created" | "partiallyfilled" | "filled" | "failed" | "pending";

type Raw = Record<string, unknown>;
const obj = (v: unknown): Raw | undefined =>
  v && typeof v === "object" && !Array.isArray(v) ? (v as Raw) : undefined;

export function parseOrderStatus(body: unknown): OrderStatus {
  const b = obj(body);
  const inner = obj(b?.data);
  const status =
    typeof b?.status === "string" ? b.status : typeof inner?.status === "string" ? inner.status : "";
  const raw = status.toLowerCase();
  return raw === "created" || raw === "partiallyfilled" || raw === "filled" || raw === "failed"
    ? raw
    : "pending";
}

export type Position = {
  pubkey: string | null;
  marketId: string | null;
  avgPriceUsd: bigint | null;
  markPriceUsd: bigint | null;
  valueUsd: bigint | null;
  costUsd: bigint | null;
  pnlUsd: bigint | null;
  openedAt: bigint | null;
  eventTitle: string | null;
  outcomeTitle: string | null;
  closeTime: bigint | null;
  isYes: boolean;
  contractsMicro: bigint;
  openOrders: number;
  claimable: boolean;
  claimed: boolean;
  marketStatus: "open" | "closed" | "cancelled" | "unknown";
  result: "yes" | "no" | null;
};

export function parsePosition(body: unknown): Position {
  const p = obj(body);
  const micro =
    typeof p?.contractsMicro === "string" && /^\d+$/.test(p.contractsMicro)
      ? BigInt(p.contractsMicro)
      : undefined;
  if (!p || micro === undefined || typeof p.isYes !== "boolean")
    throw new Error("That is not a position from Jupiter");
  const market = obj(p.marketMetadata);
  const status = market?.status;
  const result = market?.result;
  const usd = (v: unknown): bigint | null => (typeof v === "string" && /^-?\d+$/.test(v) ? BigInt(v) : null);
  return {
    avgPriceUsd: usd(p.avgPriceUsd),
    markPriceUsd: usd(p.markPriceUsd),
    valueUsd: usd(p.valueUsd),
    costUsd: usd(p.totalCostUsd),
    pnlUsd: usd(p.pnlUsdAfterFees ?? p.pnlUsd),
    pubkey: typeof p.pubkey === "string" ? p.pubkey : null,
    marketId: typeof p.marketId === "string" ? p.marketId : null,
    openedAt: typeof p.openedAt === "number" ? BigInt(Math.trunc(p.openedAt)) : null,
    eventTitle:
      typeof obj(p.eventMetadata)?.title === "string"
        ? feedText(obj(p.eventMetadata)?.title as string)
        : null,
    outcomeTitle: typeof market?.title === "string" ? feedText(market.title) : null,
    closeTime: typeof market?.closeTime === "number" ? BigInt(Math.trunc(market.closeTime)) : null,
    isYes: p.isYes,
    contractsMicro: micro,
    openOrders: typeof p.openOrders === "number" ? p.openOrders : 0,
    claimable: p.claimable === true,
    claimed: p.claimed === true,
    marketStatus: status === "open" || status === "closed" || status === "cancelled" ? status : "unknown",
    result: result === "yes" || result === "no" ? result : null,
  };
}

export type BetState =
  | { kind: "placing" }
  | { kind: "unfilled" }
  | { kind: "failed" }
  | { kind: "partly-filled"; contractsMicro: bigint }
  | { kind: "open"; contractsMicro: bigint }
  | { kind: "awaiting-result"; contractsMicro: bigint }
  | { kind: "won"; payoutMicro: bigint; claim: "claim-needed" | "waiting" | "claimed" }
  | { kind: "lost" }
  | { kind: "cancelled" };

export function betState(input: {
  order: OrderStatus | undefined;
  position: Position | undefined;
}): BetState {
  const { order, position } = input;
  if (!position || position.contractsMicro === 0n) {
    if (order === "failed") return { kind: "failed" };
    if (order === "created" || order === "partiallyfilled" || (position && position.openOrders > 0))
      return { kind: "unfilled" };
    return { kind: "placing" };
  }
  if (position.marketStatus === "cancelled") return { kind: "cancelled" };
  if (position.marketStatus === "open" || position.marketStatus === "unknown") {
    if (order === "partiallyfilled" || (order === "created" && position.openOrders > 0))
      return { kind: "partly-filled", contractsMicro: position.contractsMicro };
    return { kind: "open", contractsMicro: position.contractsMicro };
  }
  if (position.result === null) return { kind: "awaiting-result", contractsMicro: position.contractsMicro };
  const won = position.isYes === (position.result === "yes");
  if (!won) return { kind: "lost" };
  return {
    kind: "won",
    payoutMicro: position.contractsMicro,
    claim: position.claimed ? "claimed" : position.claimable ? "claim-needed" : "waiting",
  };
}

/** A bet with nothing left to happen: lost, cancelled, failed, or won and claimed. */
export function betIsOver(state: BetState): boolean {
  return (
    state.kind === "lost" ||
    state.kind === "cancelled" ||
    state.kind === "failed" ||
    (state.kind === "won" && state.claim === "claimed")
  );
}
