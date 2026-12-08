import {
  getForfeitedEventEncoder,
  getLostCardForfeitedEventEncoder,
  getReclaimedEventEncoder,
  getSettledEventEncoder,
  KASOR_PROGRAM_ADDRESS,
} from "@kasor/sdk";
import { getBase64Decoder } from "@solana/kit";
import { describe, expect, it } from "vitest";
import {
  claimNote,
  exitForPlayer,
  exitFromLogs,
  exitMessage,
  exitOfTransaction,
  exitTitle,
} from "../src/lib/exit";

const PLAYER = "4swUjH2vW5yQxVv9bW6mY1bP6C3mQ1Ea2R7x8Z5TKWhR";
const BOT = "Ev4Bgpi3ApTgx91r3mfcwZzi9hD1cantmUJ9qbyLLwZk";
const CARD = "8QLm4qMQzG9AnCVTMsyB7Mo3ixNfvYZ2Cmv3DRcryjfy";

const line = (bytes: Uint8Array) => `Program data: ${getBase64Decoder().decode(bytes)}`;
/** Logs as the chain writes them: the lines inside one call of the Kasor program. */
const inKasor = (lines: string[]) => [
  `Program ${KASOR_PROGRAM_ADDRESS} invoke [1]`,
  ...lines,
  `Program ${KASOR_PROGRAM_ADDRESS} success`,
];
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
    const exit = exitFromLogs(inKasor(["Program log: x", settled(PLAYER, false)]));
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
    expect(exitFromLogs(inKasor([reclaimed]))?.kind).toBe("reclaimed");
  });
  it("finds nothing in logs without a program event", () => {
    expect(exitFromLogs(inKasor(["Program log: hello"]))).toBeUndefined();
    expect(exitFromLogs(inKasor(["Program data: AAAA"]))).toBeUndefined();
  });
  it("takes no event another program logged, even one carrying a Kasor event's bytes", () => {
    const token = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";
    const elsewhere = [`Program ${token} invoke [1]`, settled(PLAYER, false), `Program ${token} success`];
    expect(exitFromLogs(elsewhere)).toBeUndefined();
    expect(exitFromLogs([settled(PLAYER, false)])).toBeUndefined();
  });
  it("takes nothing from a transaction that failed", () => {
    const logs = inKasor([settled(PLAYER, false)]);
    expect(exitOfTransaction({ meta: { err: null, logMessages: logs } })).toMatchObject({ kind: "settled" });
    expect(
      exitOfTransaction({ meta: { err: { InstructionError: [0, "Custom"] }, logMessages: logs } }),
    ).toBeUndefined();
    expect(exitOfTransaction(null)).toBeUndefined();
  });
});

describe("what the Card screen says", () => {
  it("is the Player's own give-up when the Player called Settle", () => {
    expect(exitMessage(exitFromLogs(inKasor([settled(PLAYER, false)])))).toBe(
      "You gave up the Card. It was sold for $48.45 and your share of $34.31 was paid to you.",
    );
  });
  it("says the share waits in Collect when it went to the Claim account", () => {
    expect(exitMessage(exitFromLogs(inKasor([settled(PLAYER, true)])))).toContain(
      "your share of $34.31 is waiting in Collect",
    );
  });
  it("is a sale after the Deadline when someone else called Settle", () => {
    expect(exitMessage(exitFromLogs(inKasor([settled(BOT, true)])))).toBe(
      "The Card was sold after its Deadline for $48.45. Your share of $34.31 is waiting in Collect.",
    );
    expect(exitMessage(exitFromLogs(inKasor([settled(BOT, false)])))).toContain("was paid to you");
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
  const history = [inKasor([forPlayer(BOT, BOT)]), inKasor([forPlayer(PLAYER, PLAYER)])];

  it("shows Ana her own exit, not Ben's newer one", () => {
    expect(exitForPlayer(history, PLAYER, CARD)).toMatchObject({ player: PLAYER, kind: "settled" });
  });
  it("shows Ben his own", () => {
    expect(exitForPlayer(history, BOT, CARD)).toMatchObject({ player: BOT });
  });
  it("shows nothing for another Card's exit in the same history", () => {
    const OTHER_CARD = "2MLihw14FcQM6araywX75XwmRsnPLwQvqHuEjWhU8zD5";
    expect(exitForPlayer(history, PLAYER, OTHER_CARD)).toBeUndefined();
  });
  it("shows a third wallet nothing, so the screen says only that the Loan is closed", () => {
    expect(exitForPlayer(history, CY, CARD)).toBeUndefined();
    expect(exitForPlayer(history, undefined, CARD)).toBeUndefined();
    expect(exitMessage(exitForPlayer(history, CY, CARD))).toBe("This Loan is closed.");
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
    expect(exitFromLogs(inKasor([forfeitedLine(2_000_000n)]))).toEqual({
      kind: "forfeited",
      loanNumber: 40n,
      card: CARD,
      player: PLAYER,
      principal: 30_000_000n,
      fee: 300_000n,
      receiptSwept: 2_000_000n,
    });
  });

  it("says what was owed, that the debt is cleared and that nothing more is owed or paid", () => {
    const text = exitMessage(exitFromLogs(inKasor([forfeitedLine(0n)])));
    expect(text).toMatch(/^The Loan was not repaid in time, so the Card became ours\./);
    expect(text).toMatch(/debt of \$30\.30 is cleared/);
    expect(text).toMatch(/nothing more is owed and nothing is paid to you/);
    expect(text).not.toMatch(/Collect/);
    expect(text).not.toMatch(/forfeit|draw|reclaim/i);
  });

  it("points to Collect when an amount was swept to the Claim account", () => {
    expect(exitMessage(exitFromLogs(inKasor([forfeitedLine(2_000_000n)])))).toMatch(/\$2 .* is in Collect/);
  });

  it("is told apart from a sale and from a repayment, by heading and by words", () => {
    const sold = exitFromLogs(inKasor([settled(BOT, true)]));
    const repaid = exitFromLogs(
      inKasor([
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
      ]),
    );
    const ours = exitFromLogs(inKasor([forfeitedLine(0n)]));
    expect([exitTitle(sold), exitTitle(repaid), exitTitle(ours)]).toEqual([
      "Card sold",
      "Card returned",
      "The Card became ours",
    ]);
    expect(exitMessage(repaid)).toBe("You repaid $30.30 and have the Card back.");
    expect(exitMessage(sold)).toMatch(/sold after its Deadline/);
  });

  it("shows a Player only their own Loan's ending, and the newest first", () => {
    const history = [inKasor([forfeitedLine(0n, PLAYER, 41n)]), inKasor([forfeitedLine(0n, PLAYER, 40n)])];
    expect(exitForPlayer(history, PLAYER, CARD)).toMatchObject({ kind: "forfeited", loanNumber: 41n });
    expect(exitForPlayer([inKasor([forfeitedLine(0n, BOT)])], PLAYER, CARD)).toBeUndefined();
  });
});

describe("the sentence follows what the Claim account holds now", () => {
  const sold = () => exitFromLogs(inKasor([settled(BOT, true)]));
  it("while something is waiting, it says the share is waiting", () => {
    expect(exitMessage(sold(), 34_310_000n)).toBe(
      "The Card was sold after its Deadline for $48.45. Your share of $34.31 is waiting in Collect.",
    );
  });
  it("once the Claim account is empty, it says the share was collected", () => {
    expect(exitMessage(sold(), 0n)).toBe(
      "The Card was sold after its Deadline for $48.45. Your share of $34.31 was collected.",
    );
    expect(exitMessage(exitFromLogs(inKasor([settled(PLAYER, true)])), 0n)).toContain(
      "your share of $34.31 was collected",
    );
  });
  it("before the Claim account has been read, it keeps to what the sale showed", () => {
    expect(exitMessage(sold(), undefined)).toContain("is waiting in Collect");
  });
  it("a share paid straight to the wallet never changes", () => {
    expect(exitMessage(exitFromLogs(inKasor([settled(BOT, false)])), 0n)).toContain("was paid to you");
    expect(exitMessage(exitFromLogs(inKasor([settled(BOT, false)])), 5_000_000n)).toContain(
      "was paid to you",
    );
  });
  it("a sweep from a Card that became ours follows the same truth", () => {
    expect(exitMessage(exitFromLogs(inKasor([forfeitedLine(2_000_000n)])), 0n)).toMatch(
      /\$2 .* was collected/,
    );
    expect(exitMessage(exitFromLogs(inKasor([forfeitedLine(2_000_000n)])), 2_000_000n)).toMatch(
      /\$2 .* is in Collect/,
    );
  });
  it("with shares from two Cards waiting, each Card says its own share and Collect shows the total", () => {
    const one = sold();
    const total = 54_310_000n;
    expect(exitMessage(one, total)).toContain("Your share of $34.31 is waiting in Collect");
    expect(claimNote(one, total)).toBe(
      "Collect takes everything waiting for you, $54.31 in all, including shares from your other Cards.",
    );
    expect(exitMessage(one, 0n)).toContain("was collected");
    expect(claimNote(one, 0n)).toBeUndefined();
  });
  it("says nothing extra when the total is only this Card's share", () => {
    expect(claimNote(sold(), 34_310_000n)).toBeUndefined();
    expect(claimNote(undefined, 5_000_000n)).toBeUndefined();
    expect(claimNote(sold(), undefined)).toBeUndefined();
  });
});

describe("a Loan closed because its compressed Card was lost, from its LostCardForfeited event", () => {
  const lostLine = (principal: bigint, receiptSwept = 0n, ownerNow: string | null = BOT) =>
    line(
      new Uint8Array(
        getLostCardForfeitedEventEncoder().encode({
          loanNumber: 42n,
          card: CARD as never,
          player: PLAYER as never,
          caller: BOT as never,
          ownerNow: ownerNow as never,
          principal,
          fee: principal / 100n,
          receiptBalance: receiptSwept,
          receiptSwept,
        }),
      ),
    );

  it("reads the Loan, the debt, who holds the Card now and the swept amount", () => {
    expect(exitFromLogs(inKasor([lostLine(30_000_000n, 2_000_000n)]))).toEqual({
      kind: "lost",
      loanNumber: 42n,
      card: CARD,
      player: PLAYER,
      principal: 30_000_000n,
      fee: 300_000n,
      receiptSwept: 2_000_000n,
      ownerNow: BOT,
    });
    expect(exitFromLogs(inKasor([lostLine(30_000_000n, 0n, null)]))).toMatchObject({
      kind: "lost",
      ownerNow: null,
    });
  });

  it("tells the Player the Card was lost and the debt is cleared, naming no one who did it, in the app's words", () => {
    const text = exitMessage(exitFromLogs(inKasor([lostLine(30_000_000n)])));
    expect(text).toMatch(
      /^This Card was moved, burned or locked for good while we held it, so the Loan was closed\./,
    );
    expect(text).not.toMatch(/Collector Crypt/);
    expect(text).toMatch(/debt of \$30\.30 is cleared/);
    expect(text).not.toMatch(/forfeit|draw|reclaim|became ours/i);
    expect(exitMessage(exitFromLogs(inKasor([lostLine(0n)])))).toMatch(
      /before you borrowed\. Nothing is owed\./,
    );
    expect(exitMessage(exitFromLogs(inKasor([lostLine(30_000_000n, 2_000_000n)])), 2_000_000n)).toMatch(
      /\$2 .* is in Collect/,
    );
    expect(exitTitle(exitFromLogs(inKasor([lostLine(30_000_000n)])))).toBe("Card lost");
  });
});
