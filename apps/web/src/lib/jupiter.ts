import { type Leverage, PERPS_MIN_COLLATERAL, type Side } from "./borrow";
import { MARKETS, type MarketKey } from "./markets";

/**
 * Mainnet only, and never reached in this devnet build: after the Draw confirms, Jupiter's API builds the
 * open-position transaction, the Player signs it, and it is sent back through Jupiter within about 45 seconds
 * (ticket 03). Untested live: nothing here has been sent on mainnet.
 */
export const JUPITER_PERPS = "https://perps-api.jup.ag/v2";
const MAX_SLIPPAGE_BPS = "200";

export type IncreaseRequest = {
  asset: string;
  inputToken: "USDC";
  inputTokenAmount: string;
  side: Side;
  maxSlippageBps: string;
  leverage: string;
  walletAddress: string;
};

export function buildIncreaseRequest(input: {
  wallet: string;
  market: MarketKey;
  /** Principal in USDC base units; Jupiter needs at least $10 of collateral. */
  principal: bigint;
  side: Side;
  leverage: Leverage;
}): IncreaseRequest {
  if (input.principal < PERPS_MIN_COLLATERAL)
    throw new Error("Jupiter Perps needs at least $10 of collateral");
  return {
    asset: MARKETS[input.market].jupiterAsset,
    inputToken: "USDC",
    inputTokenAmount: input.principal.toString(),
    side: input.side,
    maxSlippageBps: MAX_SLIPPAGE_BPS,
    leverage: String(input.leverage),
    walletAddress: input.wallet,
  };
}

export type IncreaseResponse = {
  position: string;
  /** Base64 v0 transaction: signed by Jupiter's API keeper, waiting for the Player. */
  transaction: string;
  entryPriceUsd: string;
  liquidationPriceUsd: string;
  /** Position size in USD micro-units. */
  sizeUsd: string;
  /** The blockhash's last valid height; the instruction itself expires about 45 seconds after the request. */
  lastValidBlockHeight: string;
};

export function parseIncreaseResponse(body: unknown): IncreaseResponse {
  const b = body as {
    positionPubkey?: unknown;
    serializedTxBase64?: unknown;
    quote?: { averagePriceUsd?: unknown; liquidationPriceUsd?: unknown; positionSizeUsd?: unknown };
    txMetadata?: { lastValidBlockHeight?: unknown };
  };
  if (typeof b?.positionPubkey !== "string" || typeof b.serializedTxBase64 !== "string" || !b.quote) {
    throw new Error("Jupiter returned no open-position transaction");
  }
  const { averagePriceUsd, liquidationPriceUsd, positionSizeUsd } = b.quote;
  if (
    typeof averagePriceUsd !== "string" ||
    typeof liquidationPriceUsd !== "string" ||
    typeof positionSizeUsd !== "string"
  ) {
    throw new Error("Jupiter's quote is missing fields");
  }
  return {
    position: b.positionPubkey,
    transaction: b.serializedTxBase64,
    entryPriceUsd: averagePriceUsd,
    liquidationPriceUsd,
    sizeUsd: positionSizeUsd,
    lastValidBlockHeight: String(b.txMetadata?.lastValidBlockHeight ?? ""),
  };
}

/** The body of `POST /v2/transaction/execute`: Jupiter adds its keeper signature and submits. */
export function buildExecuteRequest(signedTransactionBase64: string) {
  return { action: "increase-position", serializedTxBase64: signedTransactionBase64 };
}

export async function requestIncrease(request: IncreaseRequest): Promise<IncreaseResponse> {
  const res = await fetch(`${JUPITER_PERPS}/positions/increase`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(request),
  });
  if (!res.ok) throw new Error(`Jupiter refused the open-position request (${res.status})`);
  return parseIncreaseResponse(await res.json());
}

export async function executeIncrease(signedTransactionBase64: string): Promise<{ txid: string }> {
  const res = await fetch(`${JUPITER_PERPS}/transaction/execute`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(buildExecuteRequest(signedTransactionBase64)),
  });
  if (!res.ok) throw new Error(`Jupiter did not accept the signed transaction (${res.status})`);
  const body = (await res.json()) as { txid?: unknown };
  if (typeof body.txid !== "string") throw new Error("Jupiter returned no transaction id");
  return { txid: body.txid };
}
