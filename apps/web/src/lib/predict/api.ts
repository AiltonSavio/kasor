import {
  classifyOrderError,
  type OrderRefusal,
  type OrderRequest,
  type PlacedOrder,
  PREDICTION_API,
  parseOrderResponse,
} from "./order";
import { type OrderStatus, type Position, parseOrderStatus, parsePosition } from "./state";

type Fetch = typeof fetch;
type Raw = Record<string, unknown>;
const obj = (v: unknown): Raw | undefined =>
  v && typeof v === "object" && !Array.isArray(v) ? (v as Raw) : undefined;

async function json(res: Response): Promise<unknown> {
  try {
    return await res.json();
  } catch {
    return undefined;
  }
}

/** `POST /orders`: the unsigned order, or why it was refused. Keyless requests are limited to one every two seconds. */
export async function postOrder(
  request: OrderRequest,
  fetchFn: Fetch = fetch,
): Promise<{ ok: true; placed: PlacedOrder } | { ok: false; refusal: OrderRefusal }> {
  let res: Response;
  try {
    res = await fetchFn(`${PREDICTION_API}/orders`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(request),
    });
  } catch {
    return { ok: false, refusal: { kind: "try-again", apiCode: null, message: null } };
  }
  const body = await json(res);
  if (!res.ok) return { ok: false, refusal: classifyOrderError(res.status, body) };
  try {
    return { ok: true, placed: parseOrderResponse(body) };
  } catch {
    return { ok: false, refusal: { kind: "try-again", apiCode: null, message: null } };
  }
}

/** `GET /orders/status/{orderPubkey}`; an order the API does not know yet (right after sending) reads as pending. */
export async function getOrderStatus(orderPubkey: string, fetchFn: Fetch = fetch): Promise<OrderStatus> {
  try {
    const res = await fetchFn(`${PREDICTION_API}/orders/status/${orderPubkey}`);
    return res.ok ? parseOrderStatus(await json(res)) : "pending";
  } catch {
    return "pending";
  }
}

/** `GET /positions?ownerPubkey=`: every position of the wallet, newest data. */
export async function getPositions(owner: string, fetchFn: Fetch = fetch): Promise<Position[]> {
  const res = await fetchFn(`${PREDICTION_API}/positions?ownerPubkey=${owner}`);
  if (!res.ok) throw new Error(`The positions answered ${res.status}`);
  const data = obj(await json(res))?.data;
  if (!Array.isArray(data)) return [];
  return data.flatMap((p) => {
    try {
      return [parsePosition(p)];
    } catch {
      return [];
    }
  });
}

export type LiveMarket = {
  open: boolean;
  closeTime: bigint | null;
  yesPriceUsd: bigint | null;
  noPriceUsd: bigint | null;
  result: "yes" | "no" | null;
};

/** `GET /markets/{marketId}`: the price now and, once there is one, the result. */
export async function getMarket(marketId: string, fetchFn: Fetch = fetch): Promise<LiveMarket> {
  const res = await fetchFn(`${PREDICTION_API}/markets/${marketId}`);
  if (!res.ok) throw new Error(`The market answered ${res.status}`);
  const m = obj(await json(res));
  const pricing = obj(m?.pricing);
  const num = (v: unknown) =>
    typeof v === "number" && v > 0
      ? BigInt(Math.trunc(v))
      : typeof v === "string" && /^\d+$/.test(v) && v !== "0"
        ? BigInt(v)
        : null;
  const closeTime = typeof m?.closeTime === "number" ? BigInt(Math.trunc(m.closeTime)) : null;
  return {
    open: m?.status === "open",
    closeTime,
    yesPriceUsd: num(pricing?.buyYesPriceUsd),
    noPriceUsd: num(pricing?.buyNoPriceUsd),
    result: m?.result === "yes" || m?.result === "no" ? m.result : null,
  };
}

/** `POST /positions/{positionPubkey}/claim`: the unsigned claim transaction. */
export async function postClaim(
  positionPubkey: string,
  owner: string,
  fetchFn: Fetch = fetch,
): Promise<{ ok: true; transaction: string } | { ok: false; status: number; message: string | null }> {
  const res = await fetchFn(`${PREDICTION_API}/positions/${positionPubkey}/claim`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ ownerPubkey: owner }),
  });
  const body = obj(await json(res));
  if (res.ok && typeof body?.transaction === "string") return { ok: true, transaction: body.transaction };
  return { ok: false, status: res.status, message: typeof body?.message === "string" ? body.message : null };
}

/** `POST /execute`: sends a signed round order through Jupiter; a round settles in this swap. Behind the rounds switch, off today. */
export async function postExecute(
  signedTransaction: string,
  context: unknown,
  fetchFn: Fetch = fetch,
): Promise<{ ok: true; signature: string } | { ok: false; message: string }> {
  try {
    const res = await fetchFn(`${PREDICTION_API}/execute`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ signedTransaction, context }),
    });
    const body = obj(await json(res));
    if (res.ok && body?.status === "Success" && typeof body.signature === "string" && !body.error) {
      return { ok: true, signature: body.signature };
    }
    return {
      ok: false,
      message: typeof body?.message === "string" ? body.message : `The send answered ${res.status}`,
    };
  } catch {
    return { ok: false, message: "The send could not be reached" };
  }
}
