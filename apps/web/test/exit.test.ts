import { getReclaimedEventEncoder, getSettledEventEncoder } from "@card-margin/sdk";
import { getBase64Decoder } from "@solana/kit";
import { describe, expect, it } from "vitest";
import { exitForPlayer, exitFromLogs, exitMessage } from "../src/lib/exit";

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
