import { getForfeitedEventEncoder, getReclaimedEventEncoder, getSettledEventEncoder } from "@card-margin/sdk";
import { getBase64Decoder } from "@solana/kit";
import { describe, expect, it } from "vitest";
import { exitForPlayer, exitFromLogs, exitMessage, exitTitle } from "../src/lib/exit";

const PLAYER = "4swUjH2vW5yQxVv9bW6mY1bP6C3mQ1Ea2R7x8Z5TKWhR";
const BOT = "Ev4Bgpi3ApTgx91r3mfcwZzi9hD1cantmUJ9qbyLLwZk";
const CARD = "8QLm4qMQzG9AnCVTMsyB7Mo3ixNfvYZ2Cmv3DRcryjfy";

const line = (bytes: Uint8Array) => `Program data: ${getBase64Decoder().decode(bytes)}`;
const settled = (caller: string, toClaim: boolean) =>
  line(
    new Uint8Array(
      getSettledEventEncoder().encode({
        loanNumber: 39n,
        card: CARD as never,
        player: PLAYER as never,
        caller: caller as never,
        price: 48_450_000n,
        toPool: 14_140_000n,
        toPlayer: 34_310_000n,
        priorBalance: 0n,
        toClaim,
      }),
    ),
  );

describe("how a Loan ended, from its Settled event", () => {
  it("reads who settled, the price and the Player's share", () => {
    const exit = exitFromLogs(["Program log: x", settled(PLAYER, false)]);
    expect(exit).toMatchObject({
      kind: "settled",
      caller: PLAYER,
      player: PLAYER,
      price: 48_450_000n,
      toPlayer: 34_310_000n,
      toClaim: false,
    });
  });
  it("reads a Reclaimed event as the Player taking the Card back", () => {
    const reclaimed = line(
      new Uint8Array(
        getReclaimedEventEncoder().encode({
          loanNumber: 39n,
          card: CARD as never,
          player: PLAYER as never,
          paid: 14_140_000n,
        } as never),
      ),
    );
    expect(exitFromLogs([reclaimed])?.kind).toBe("reclaimed");
  });
  it("finds nothing in logs without a program event", () => {
    expect(exitFromLogs(["Program log: hello"])).toBeUndefined();
    expect(exitFromLogs(["Program data: AAAA"])).toBeUndefined();
  });
});

describe("what the Card screen says", () => {
  it("is the Player's own give-up when the Player called Settle", () => {
    expect(exitMessage(exitFromLogs([settled(PLAYER, false)]))).toBe(
      "You gave up the Card. It was sold for $48.45 and your share of $34.31 was paid to you.",
    );
  });
  it("says the share waits in Collect when it went to the Claim account", () => {
    expect(exitMessage(exitFromLogs([settled(PLAYER, true)]))).toContain(
      "your share of $34.31 is waiting in Collect",
    );
  });
  it("is a sale after the Deadline when someone else called Settle", () => {
    expect(exitMessage(exitFromLogs([settled(BOT, true)]))).toBe(
      "The Card was sold after its Deadline for $48.45. Your share of $34.31 is waiting in Collect.",
    );
    expect(exitMessage(exitFromLogs([settled(BOT, false)]))).toContain("was paid to you");
  });
  it("says only what is known when the event cannot be read", () => {
    expect(exitMessage(undefined)).toBe("This Loan is closed.");
  });
});

describe("whose exit a closed Loan shows", () => {
  const CY = "CyPlayer111111111111111111111111111111111111";
  const forPlayer = (player: string, caller: string) =>
    line(
      new Uint8Array(
        getSettledEventEncoder().encode({
          loanNumber: 1n,
          card: CARD as never,
          player: player as never,
          caller: caller as never,
          price: 10_000_000n,
          toPool: 4_000_000n,
          toPlayer: 6_000_000n,
          priorBalance: 0n,
          toClaim: false,
        }),
      ),
    );
  // Newest first: Ben's sale of the same Card came after Ana's.
  const history = [[forPlayer(BOT, BOT)], [forPlayer(PLAYER, PLAYER)]];

  it("shows Ana her own exit, not Ben's newer one", () => {
    expect(exitForPlayer(history, PLAYER)).toMatchObject({ player: PLAYER, kind: "settled" });
  });
  it("shows Ben his own", () => {
    expect(exitForPlayer(history, BOT)).toMatchObject({ player: BOT });
  });
  it("shows a third wallet nothing, so the screen says only that the Loan is closed", () => {
    expect(exitForPlayer(history, CY)).toBeUndefined();
    expect(exitForPlayer(history, undefined)).toBeUndefined();
    expect(exitMessage(exitForPlayer(history, CY))).toBe("This Loan is closed.");
  });
});

const forfeitedLine = (receiptSwept: bigint, player = PLAYER, loanNumber = 40n) =>
  line(
    new Uint8Array(
      getForfeitedEventEncoder().encode({
        loanNumber,
        card: CARD as never,
        player: player as never,
        caller: BOT as never,
        treasury: BOT as never,
        principal: 30_000_000n,
        fee: 300_000n,
        receiptBalance: receiptSwept,
        receiptSwept,
      }),
    ),
  );

describe("a Loan that ended with the Card becoming ours, from its Forfeited event", () => {
  it("reads the Loan number, the debt and the swept amount", () => {
    expect(exitFromLogs([forfeitedLine(2_000_000n)])).toEqual({
      kind: "forfeited",
      loanNumber: 40n,
      player: PLAYER,
      principal: 30_000_000n,
      fee: 300_000n,
      receiptSwept: 2_000_000n,
    });
  });

  it("says what was owed, that the debt is cleared and that nothing more is owed or paid", () => {
    const text = exitMessage(exitFromLogs([forfeitedLine(0n)]));
    expect(text).toMatch(/^The Loan was not repaid in time, so the Card became ours\./);
    expect(text).toMatch(/debt of \$30\.30 is cleared/);
    expect(text).toMatch(/nothing more is owed and nothing is paid to you/);
    expect(text).not.toMatch(/Collect/);
    expect(text).not.toMatch(/forfeit|draw|reclaim/i);
  });

  it("points to Collect when an amount was swept to the Claim account", () => {
    expect(exitMessage(exitFromLogs([forfeitedLine(2_000_000n)]))).toMatch(/\$2 .* is in Collect/);
  });

  it("is told apart from a sale and from a repayment, by heading and by words", () => {
    const sold = exitFromLogs([settled(BOT, true)]);
    const repaid = exitFromLogs([
      line(
        new Uint8Array(
          getReclaimedEventEncoder().encode({
            loanNumber: 41n,
            card: CARD as never,
            player: PLAYER as never,
            paid: 30_300_000n,
          } as never),
        ),
      ),
    ]);
    const ours = exitFromLogs([forfeitedLine(0n)]);
    expect([exitTitle(sold), exitTitle(repaid), exitTitle(ours)]).toEqual([
      "Card sold",
      "Card returned",
      "The Card became ours",
    ]);
    expect(exitMessage(repaid)).toBe("You repaid $30.30 and have the Card back.");
    expect(exitMessage(sold)).toMatch(/sold after its Deadline/);
  });

  it("shows a Player only their own Loan's ending, and the newest first", () => {
    const history = [[forfeitedLine(0n, PLAYER, 41n)], [forfeitedLine(0n, PLAYER, 40n)]];
    expect(exitForPlayer(history, PLAYER)).toMatchObject({ kind: "forfeited", loanNumber: 41n });
    expect(exitForPlayer([[forfeitedLine(0n, BOT)]], PLAYER)).toBeUndefined();
  });
});
