import { describe, expect, it } from "vitest";
import { betState, parseOrderStatus, parsePosition } from "../src/lib/predict/state";

const position = (over: Record<string, unknown> = {}) => ({
  pubkey: "Pos1",
  marketId: "POLY-1-0",
  isYes: true,
  contracts: "5",
  contractsMicro: "5520000",
  contractsDecimal: "5.52",
  totalCostUsd: "4857600",
  avgPriceUsd: "880000",
  payoutUsd: "5520000",
  openOrders: 0,
  claimable: false,
  claimed: false,
  claimedUsd: "0",
  marketMetadata: { status: "open", result: null },
  ...over,
});

describe("the order's status", () => {
  it("reads the four statuses the API names", () => {
    for (const s of ["created", "partiallyfilled", "filled", "failed"] as const)
      expect(parseOrderStatus({ status: s })).toBe(s);
  });
  it("reads a status inside a data wrapper, in any letter case", () => {
    expect(parseOrderStatus({ data: { status: "Filled" } })).toBe("filled");
  });
  it("calls a status the API has not named, or a body with none, pending", () => {
    expect(parseOrderStatus({ status: "pending" })).toBe("pending");
    expect(parseOrderStatus({ error: "no order history found" })).toBe("pending");
    expect(parseOrderStatus(null)).toBe("pending");
  });
});

describe("what the Player's bet is doing", () => {
  it("is being placed until the order is on the chain", () => {
    expect(betState({ order: undefined, position: undefined })).toEqual({ kind: "placing" });
    expect(betState({ order: "pending", position: undefined })).toEqual({ kind: "placing" });
  });

  it("is unfilled while the order waits for a keeper, with or without a position yet", () => {
    expect(betState({ order: "created", position: undefined })).toEqual({ kind: "unfilled" });
    expect(
      betState({
        order: "created",
        position: parsePosition(position({ contractsMicro: "0", contracts: "0", openOrders: 1 })),
      }),
    ).toEqual({ kind: "unfilled" });
  });

  it("has failed when the order could not be filled and nothing is held", () => {
    expect(betState({ order: "failed", position: undefined })).toEqual({ kind: "failed" });
  });

  it("is partly filled while some contracts are held and the order is still open", () => {
    const p = parsePosition(position({ contractsMicro: "2000000", openOrders: 1 }));
    expect(betState({ order: "partiallyfilled", position: p })).toEqual({
      kind: "partly-filled",
      contractsMicro: 2_000_000n,
    });
  });

  it("is open once filled, while the market trades", () => {
    expect(betState({ order: "filled", position: parsePosition(position()) })).toEqual({
      kind: "open",
      contractsMicro: 5_520_000n,
    });
  });

  it("is open from the position alone, when the order is closed and no longer listed", () => {
    expect(betState({ order: undefined, position: parsePosition(position()) })).toEqual({
      kind: "open",
      contractsMicro: 5_520_000n,
    });
  });

  it("awaits the result once the market has closed without one", () => {
    const p = parsePosition(position({ marketMetadata: { status: "closed", result: null } }));
    expect(betState({ order: "filled", position: p })).toEqual({
      kind: "awaiting-result",
      contractsMicro: 5_520_000n,
    });
  });

  it("is won and claimable when the result matches the side and the API says claimable, paying $1 a contract", () => {
    const p = parsePosition(
      position({ claimable: true, marketMetadata: { status: "closed", result: "yes" } }),
    );
    expect(betState({ order: "filled", position: p })).toEqual({
      kind: "won",
      payoutMicro: 5_520_000n,
      claim: "claim-needed",
    });
  });

  it("is won but not yet claimable in the moment between the result and the claim opening", () => {
    const p = parsePosition(position({ marketMetadata: { status: "closed", result: "yes" } }));
    expect(betState({ order: "filled", position: p })).toEqual({
      kind: "won",
      payoutMicro: 5_520_000n,
      claim: "waiting",
    });
  });

  it("is won and paid once claimed, by the Player or by the keeper after 24 hours", () => {
    const p = parsePosition(
      position({ claimed: true, claimedUsd: "5520000", marketMetadata: { status: "closed", result: "yes" } }),
    );
    expect(betState({ order: undefined, position: p })).toEqual({
      kind: "won",
      payoutMicro: 5_520_000n,
      claim: "claimed",
    });
  });

  it("is lost when the result is the other side, for a YES and for a NO position", () => {
    expect(
      betState({
        order: "filled",
        position: parsePosition(position({ marketMetadata: { status: "closed", result: "no" } })),
      }),
    ).toEqual({ kind: "lost" });
    expect(
      betState({
        order: "filled",
        position: parsePosition(
          position({ isYes: false, marketMetadata: { status: "closed", result: "yes" } }),
        ),
      }),
    ).toEqual({ kind: "lost" });
  });

  it("a NO position wins on a no result", () => {
    const p = parsePosition(
      position({ isYes: false, claimable: true, marketMetadata: { status: "closed", result: "no" } }),
    );
    expect(betState({ order: "filled", position: p })).toEqual({
      kind: "won",
      payoutMicro: 5_520_000n,
      claim: "claim-needed",
    });
  });

  it("is cancelled, with the money refunded, when the market was cancelled", () => {
    const p = parsePosition(position({ marketMetadata: { status: "cancelled", result: null } }));
    expect(betState({ order: "filled", position: p })).toEqual({ kind: "cancelled" });
  });

  it("reads fractional micro-contracts exactly, beyond what a JavaScript number holds", () => {
    const p = parsePosition(position({ contractsMicro: "9007199254740993" }));
    expect(p.contractsMicro).toBe(9_007_199_254_740_993n);
  });

  it("refuses a position that is not an object", () => {
    expect(() => parsePosition(null)).toThrow();
    expect(() => parsePosition({})).toThrow(/position/i);
  });
});
