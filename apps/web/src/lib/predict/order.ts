import type { PredictChoice, PredictOption } from "./markets";

export const PREDICTION_API = "https://api.jup.ag/prediction/v1";
/** The deposit token: USDC, the Loan's own money. */
export const USDC_MINT = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";

export type OrderRequest = {
  ownerPubkey: string;
  marketId: string;
  isYes: boolean;
  isBuy: true;
  /** USDC base units as a string. */
  depositAmount: string;
  depositMint: typeof USDC_MINT;
};

/**
 * The body of `POST /orders` for one buy. The Player owns the order and pays in USDC. A round is bought by picking its Up or Down
 * market and always as YES; any other market offers NO only where the listing gave a NO price.
 */
export function buildOrderRequest(input: {
  owner: string;
  choice: PredictChoice;
  option: PredictOption;
  side: "yes" | "no";
  amount: bigint;
}): OrderRequest {
  const { choice, option, side, amount } = input;
  if (!choice.options.some((o) => o.marketId === option.marketId))
    throw new Error("That market is not one of this choice's options");
  if (side === "no" && (choice.kind === "round" || option.noPriceUsd === null))
    throw new Error("This market has no side to buy for NO");
  if (side === "yes" && choice.kind !== "round" && option.yesPriceUsd === null)
    throw new Error("This market has no side to buy for YES");
  if (amount < choice.minOrder)
    throw new Error(`The amount is below the smallest order (${choice.minOrder})`);
  if (choice.maxOrder !== null && amount > choice.maxOrder)
    throw new Error(`The amount is above the largest order (${choice.maxOrder})`);
  return {
    ownerPubkey: input.owner,
    marketId: option.marketId,
    isYes: side === "yes",
    isBuy: true,
    depositAmount: amount.toString(),
    depositMint: USDC_MINT,
  };
}

export type PlacedOrder = {
  /** Base64 transaction, unsigned: the Player signs it. */
  transaction: string;
  requiredSigners: string[];
  /** The order and position accounts; a round settles in the swap itself and returns neither. */
  orderPubkey: string | null;
  positionPubkey: string | null;
  /** The order's own token account, and the id Jupiter gave the order (it appears inside the order instruction). */
  orderAtaPubkey: string | null;
  externalOrderId: string | null;
  /** The blockhash's last valid height, after which the transaction can no longer land. */
  lastValidBlockHeight: bigint | null;
  contractsMicro: bigint | null;
  costUsd: bigint | null;
  feeUsd: bigint | null;
  maxBuyPriceUsd: bigint | null;
  payoutUsd: bigint | null;
  /** Passed back unchanged to `POST /execute`. */
  execution: { endpoint: string; context: { type: string } & Record<string, unknown> };
};

type Raw = Record<string, unknown>;
const obj = (v: unknown): Raw | undefined =>
  v && typeof v === "object" && !Array.isArray(v) ? (v as Raw) : undefined;
const big = (v: unknown): bigint | null =>
  typeof v === "string" && /^\d+$/.test(v)
    ? BigInt(v)
    : typeof v === "number" && Number.isInteger(v) && v >= 0
      ? BigInt(v)
      : null;
const text = (v: unknown): string | null => (typeof v === "string" && v !== "" ? v : null);

/** Reads `POST /orders`. The amounts stay exact: micro-contracts and micro-USD strings become bigints. */
export function parseOrderResponse(body: unknown): PlacedOrder {
  const b = obj(body);
  const transaction = text(b?.transaction);
  const execution = obj(b?.execution);
  const context = obj(execution?.context);
  if (!b || !transaction || !execution || !context || typeof context.type !== "string") {
    throw new Error("Jupiter returned no order transaction");
  }
  const signers = Array.isArray(b.requiredSigners)
    ? b.requiredSigners.filter((s): s is string => typeof s === "string")
    : [];
  const order = obj(b.order);
  return {
    transaction,
    requiredSigners: signers,
    orderPubkey: text(order?.orderPubkey),
    positionPubkey: text(order?.positionPubkey),
    orderAtaPubkey: text(order?.orderAtaPubkey),
    externalOrderId: text(b.externalOrderId),
    lastValidBlockHeight: big(obj(b.txMeta)?.lastValidBlockHeight),
    contractsMicro: big(order?.contractsMicro),
    costUsd: big(order?.orderCostUsd),
    feeUsd: big(order?.estimatedTotalFeeUsd),
    maxBuyPriceUsd: big(order?.maxBuyPriceUsd),
    payoutUsd: big(order?.payoutUsd),
    execution: {
      endpoint: text(execution.endpoint) ?? "/api/v1/execute",
      context: context as PlacedOrder["execution"]["context"],
    },
  };
}

export type OrderRefusal = {
  kind:
    | "below-minimum"
    | "not-enough-usdc"
    | "market-unavailable"
    | "no-liquidity"
    | "market-closed"
    | "try-again"
    | "region-blocked"
    | "rate-limited"
    | "unknown";
  apiCode: string | null;
  message: string | null;
};

/** Sorts a refused `POST /orders` by what the app can do about it. The country block's reply body has not been seen; its status is. */
export function classifyOrderError(status: number, body: unknown): OrderRefusal {
  const b = obj(body);
  const apiCode = text(b?.code);
  const message = text(b?.message);
  const kind = ((): OrderRefusal["kind"] => {
    if (status === 429) return "rate-limited";
    if (status === 403 || status === 451) return "region-blocked";
    if (apiCode === "INSUFFICIENT_FUNDS") return "not-enough-usdc";
    if (message && /minimum order/i.test(message)) return "below-minimum";
    if (apiCode === "kalshi_buys_disabled") return "market-unavailable";
    if (apiCode === "no_shares_available" || apiCode === "no_route") return "no-liquidity";
    if (apiCode === "bisonfi_market_not_tradable") return "market-closed";
    if (apiCode === "bisonfi_transaction_build_failed") return "try-again";
    return "unknown";
  })();
  return { kind, apiCode, message };
}
