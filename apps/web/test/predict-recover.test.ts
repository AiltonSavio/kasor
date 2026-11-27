import { describe, expect, it } from "vitest";
import { recoverBet } from "../src/lib/predict/recover";
import { type Position, parsePosition } from "../src/lib/predict/state";
import { encodeBet, takenPositions } from "../src/lib/predict/store";

const DRAWN = 1_800_000_000n;
const PRINCIPAL = 10_000_000n;

function position(over: Partial<Position> = {}): Position {
  return {
    pubkey: "POS1",
    marketId: "POLY-1-0",
    avgPriceUsd: 470_000n,
    markPriceUsd: 470_000n,
    valueUsd: 9_700_000n,
    costUsd: 9_700_000n,
    pnlUsd: 0n,
    openedAt: DRAWN + 20n,
    eventTitle: "Harbor Gulls vs Ridge Wolves",
    outcomeTitle: "Harbor Gulls",
    closeTime: DRAWN + 86_400n,
    isYes: true,
    contractsMicro: 20_000_000n,
    openOrders: 0,
    claimable: false,
    claimed: false,
    marketStatus: "open",
    result: null,
    ...over,
  };
}
const ask = (positions: Position[], taken: string[] = []) =>
  recoverBet({
    card: "CARD",
    loanNumber: 7n,
    owner: "OWNER",
    drawnAt: DRAWN,
    principal: PRINCIPAL,
    positions,
    taken: new Set(taken),
  });

describe("finding a bet the browser forgot", () => {
  it("takes the position that opened just after the Loan and cost no more than it paid out", () => {
    const bet = ask([position()]);
    expect(bet).toMatchObject({
      kind: "order",
      card: "CARD",
      loanNumber: 7n,
      owner: "OWNER",
      marketId: "POLY-1-0",
      title: "Harbor Gulls vs Ridge Wolves",
      label: "Harbor Gulls",
      positionPubkey: "POS1",
      contractsMicro: 20_000_000n,
    });
  });
  it("finds nothing when the Player has no position", () => {
    expect(ask([])).toBeUndefined();
  });
  it("ignores a position opened long before or long after the Loan", () => {
    expect(ask([position({ openedAt: DRAWN - 3_600n })])).toBeUndefined();
    expect(ask([position({ openedAt: DRAWN + 7_200n })])).toBeUndefined();
  });
  it("ignores a position that cost more than the Loan paid out", () => {
    expect(ask([position({ costUsd: PRINCIPAL + 1n })])).toBeUndefined();
  });
  it("ignores a position another Card already remembers", () => {
    expect(ask([position()], ["POS1"])).toBeUndefined();
  });
  it("when two fit, takes the one opened first after the Loan", () => {
    const bet = ask([position({ pubkey: "LATER", openedAt: DRAWN + 300n }), position({ pubkey: "FIRST" })]);
    expect(bet?.positionPubkey).toBe("FIRST");
  });
  it("skips a position the API did not describe fully", () => {
    expect(ask([position({ openedAt: null })])).toBeUndefined();
    expect(ask([position({ pubkey: null })])).toBeUndefined();
  });
  it("reads openedAt and the titles from the API's position", () => {
    const p = parsePosition({
      pubkey: "POS9",
      marketId: "POLY-9-0",
      isYes: false,
      contractsMicro: "0",
      openedAt: 1_800_000_020,
      eventMetadata: { title: "Event" },
      marketMetadata: { title: "Outcome", status: "open", closeTime: 1_800_086_400 },
    });
    expect(p).toMatchObject({
      openedAt: 1_800_000_020n,
      eventTitle: "Event",
      outcomeTitle: "Outcome",
      closeTime: 1_800_086_400n,
    });
  });
});

describe("the positions other Cards remember", () => {
  it("lists the position account of every remembered order bet and nothing else", () => {
    const bet = (card: string, positionPubkey: string | null) =>
      encodeBet({
        kind: "order",
        card,
        loanNumber: 7n,
        owner: "O",
        marketId: "m",
        title: "t",
        label: "l",
        isYes: true,
        amount: 1n,
        closeTime: 1n,
        placedAt: 1n,
        orderPubkey: null,
        positionPubkey,
        contractsMicro: null,
        feeUsd: null,
        signature: "s",
      });
    const items: Record<string, string> = {
      "card-margin:prediction:A": bet("A", "POS-A"),
      "card-margin:prediction:B": bet("B", null),
      "card-margin:prediction:C": encodeBet({
        kind: "failed",
        card: "C",
        loanNumber: 7n,
        owner: "O",
        message: "x",
      }),
      "card-margin:wallet": "demo",
    };
    const keys = Object.keys(items);
    const storage = {
      length: keys.length,
      key: (i: number) => keys[i] ?? null,
      getItem: (k: string) => items[k] ?? null,
    };
    expect([...takenPositions(storage)]).toEqual(["POS-A"]);
  });
});
