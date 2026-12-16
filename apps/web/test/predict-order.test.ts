import { describe, expect, it } from "vitest";
import { type PredictChoice, selectChoices } from "../src/lib/predict/markets";
import {
  buildOrderRequest,
  classifyOrderError,
  parseOrderResponse,
  USDC_MINT,
} from "../src/lib/predict/order";
import real from "./fixtures/predict-order-polymarket.json";
import { real as listings } from "./helpers/predict-fixtures";

const choice = (over: Partial<PredictChoice> = {}): PredictChoice => ({
  eventId: "e",
  title: "A game",
  kind: "sports",
  closeTime: 2_000_000_000n,
  options: [
    {
      marketId: "POLY-1-0",
      label: "Home",
      yesPriceUsd: 880000n,
      noPriceUsd: null,
      closeTime: 2_000_000_000n,
    },
    {
      marketId: "POLY-2-0",
      label: "Both",
      yesPriceUsd: 400000n,
      noPriceUsd: 610000n,
      closeTime: 2_000_000_000n,
    },
  ],
  fill: "keeper",
  minOrder: 5_000_000n,
  maxOrder: null,
  ...over,
});
const OWNER = "Hk8L4ScWRYhtEbTcZDVfPwuAA1hqQaK7ShqH2ZKEShab";

describe("the order request", () => {
  it("asks for a buy with USDC from the Player's wallet, the amount as a string of base units", () => {
    const c = choice();
    expect(
      buildOrderRequest({ owner: OWNER, choice: c, option: c.options[0], side: "yes", amount: 5_250_000n }),
    ).toEqual({
      ownerPubkey: OWNER,
      marketId: "POLY-1-0",
      isYes: true,
      isBuy: true,
      depositAmount: "5250000",
      depositMint: USDC_MINT,
    });
  });

  it("buys NO only where the market has a NO price", () => {
    const c = choice();
    expect(
      buildOrderRequest({ owner: OWNER, choice: c, option: c.options[1], side: "no", amount: 6_000_000n })
        .isYes,
    ).toBe(false);
    expect(() =>
      buildOrderRequest({ owner: OWNER, choice: c, option: c.options[0], side: "no", amount: 6_000_000n }),
    ).toThrow(/no side/i);
  });

  it("refuses less than $5 and accepts exactly $5", () => {
    const c = choice();
    expect(() =>
      buildOrderRequest({ owner: OWNER, choice: c, option: c.options[0], side: "yes", amount: 4_999_999n }),
    ).toThrow(/below/i);
    expect(
      buildOrderRequest({ owner: OWNER, choice: c, option: c.options[0], side: "yes", amount: 5_000_000n })
        .depositAmount,
    ).toBe("5000000");
  });

  it("refuses an option that is not part of the choice", () => {
    const c = choice();
    const other = { marketId: "POLY-9-0", label: "x", yesPriceUsd: 1n, noPriceUsd: null, closeTime: 1n };
    expect(() =>
      buildOrderRequest({ owner: OWNER, choice: c, option: other, side: "yes", amount: 5_000_000n }),
    ).toThrow(/not one of/i);
  });

  it("works for the choices the list builds from real listings", async () => {
    const events = listings;
    const now = BigInt(Math.floor(events.now));
    const [c] = selectChoices(events.events, { now, deadline: now + 64n * 3600n });
    expect(
      buildOrderRequest({ owner: OWNER, choice: c, option: c.options[0], side: "yes", amount: 5_000_000n })
        .marketId,
    ).toBe(c.options[0].marketId);
  });
});

describe("the order response, read from a real build", () => {
  const placed = parseOrderResponse(real);

  it("carries what the Player signs and where the order and position live", () => {
    expect(placed.transaction).toBe(real.transaction);
    expect(placed.requiredSigners).toEqual([OWNER]);
    expect(placed.orderPubkey).toBe(real.order.orderPubkey);
    expect(placed.positionPubkey).toBe(real.order.positionPubkey);
    expect(placed.execution.context).toEqual({ type: "create_order" });
    expect(placed.orderAtaPubkey).toBe(real.order.orderAtaPubkey);
    expect(placed.externalOrderId).toBe(real.externalOrderId);
    expect(placed.lastValidBlockHeight).toBe(BigInt(real.txMeta.lastValidBlockHeight));
  });

  it("reads the contracts as micro-contracts and the money as micro-USD, without rounding", () => {
    expect(placed.contractsMicro).toBe(5_520_000n);
    expect(placed.costUsd).toBe(4_996_548n);
    expect(placed.maxBuyPriceUsd).toBe(880_000n);
    expect(placed.payoutUsd).toBe(5_520_000n);
    expect(placed.feeUsd).toBe(126_302n);
  });

  it("refuses a body that is not an order", () => {
    expect(() => parseOrderResponse({ code: "x" })).toThrow(/no order/i);
    expect(() => parseOrderResponse(null)).toThrow();
    expect(() => parseOrderResponse({ ...real, transaction: 5 })).toThrow();
  });
});

describe("the refusals the API gives, from real replies", () => {
  const e = (status: number, body: object) => classifyOrderError(status, body);
  it("below the minimum", () => {
    expect(
      e(400, { type: "invalid_request_error", message: "Minimum order is $5", code: "create_order_failed" })
        .kind,
    ).toBe("below-minimum");
  });
  it("not enough USDC in the wallet", () => {
    expect(e(400, { message: "Insufficient funds", code: "INSUFFICIENT_FUNDS" }).kind).toBe(
      "not-enough-usdc",
    );
  });
  it("Kalshi buys switched off, and nothing to buy at that price", () => {
    expect(
      e(400, { code: "kalshi_buys_disabled", message: "Something went wrong. Please try again" }).kind,
    ).toBe("market-unavailable");
    expect(e(400, { code: "no_shares_available" }).kind).toBe("no-liquidity");
    expect(e(400, { code: "no_route" }).kind).toBe("no-liquidity");
  });
  it("a blocked country and the keyless rate limit", () => {
    expect(e(403, {}).kind).toBe("region-blocked");
    expect(e(429, {}).kind).toBe("rate-limited");
  });
  it("anything else is unknown and keeps the code", () => {
    const r = e(500, { code: "boom", message: "x" });
    expect(r.kind).toBe("unknown");
    expect(r.apiCode).toBe("boom");
  });
});
