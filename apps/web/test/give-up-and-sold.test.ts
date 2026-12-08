import { getReclaimedEventEncoder, getSettledEventEncoder, KASOR_PROGRAM_ADDRESS } from "@kasor/sdk";
import { getBase64Decoder } from "@solana/kit";
import { describe, expect, it } from "vitest";
import { showsNoCards } from "../src/lib/giveUp";
import { readSold, recordSold } from "../src/lib/history";
import { fetchSalesOnChain, salesFromLogs } from "../src/lib/soldOnChain";

/** A batch stand-in from a one-transaction answer: a thrown answer is that call refused. */
const each =
  (one: (signature: string) => Promise<string[]>) =>
  (signatures: string[]): Promise<(string[] | undefined)[]> =>
    Promise.all(signatures.map((s) => one(s).catch(() => undefined)));

const PLAYER = "4swUjH2vW5yQxVv9bW6mY1bP6C3mQ1Ea2R7x8Z5TKWhR";
const OTHER = "Ev4Bgpi3ApTgx91r3mfcwZzi9hD1cantmUJ9qbyLLwZk";
const CARD_A = "8QLm4qMQzG9AnCVTMsyB7Mo3ixNfvYZ2Cmv3DRcryjfy";
const CARD_B = "So11111111111111111111111111111111111111112";
const line = (bytes: Uint8Array) => `Program data: ${getBase64Decoder().decode(bytes)}`;
/** Logs as the chain writes them: the lines inside one call of the Kasor program. */
const inKasor = (lines: string[]) => [
  `Program ${KASOR_PROGRAM_ADDRESS} invoke [1]`,
  ...lines,
  `Program ${KASOR_PROGRAM_ADDRESS} success`,
];
const settled = (card: string, player: string, price: bigint, toPlayer: bigint) =>
  line(
    new Uint8Array(
      getSettledEventEncoder().encode({
        loanNumber: 1n,
        card: card as never,
        player: player as never,
        caller: OTHER as never,
        price,
        toPool: price - toPlayer,
        toPlayer,
        priorBalance: 0n,
        toClaim: true,
      }),
    ),
  );

describe("Your Cards lists every Card that left by a sale", () => {
  it("reads the Bot's sale of a Card from the Settled event, for this Player only", () => {
    const sales = salesFromLogs(
      [
        { logs: inKasor([settled(CARD_A, PLAYER, 51_000_000n, 26_890_000n)]), blockTime: 1_795_000_000 },
        { logs: inKasor([settled(CARD_B, OTHER, 22_000_000n, 11_000_000n)]), blockTime: 1_795_000_100 },
      ],
      PLAYER,
    );
    expect(sales).toEqual([
      { card: CARD_A, price: 51_000_000n, received: 26_890_000n, at: 1_795_000_000_000 },
    ]);
  });

  it("keeps the transaction a sale was read from, so its row can link to it", async () => {
    const sales = await fetchSalesOnChain(PLAYER as never, {
      listSignatures: async () => [{ signature: "SIG-A", err: null, blockTime: 1_795_000_000 }],
      readLogs: each(async () => inKasor([settled(CARD_A, PLAYER, 51_000_000n, 26_890_000n)])),
    });
    expect(sales[0].signature).toBe("SIG-A");
    expect(
      salesFromLogs(
        [{ logs: inKasor([settled(CARD_A, PLAYER, 1n, 1n)]), blockTime: 1, signature: "SIG-B" }],
        PLAYER,
      )[0].signature,
    ).toBe("SIG-B");
  });

  it("does not list a repayment as a sale, and lists a Card once", () => {
    const repaid = line(
      new Uint8Array(
        getReclaimedEventEncoder().encode({
          loanNumber: 2n,
          card: CARD_B as never,
          player: PLAYER as never,
          paid: 10_100_000n,
        } as never),
      ),
    );
    const sales = salesFromLogs(
      [
        { logs: inKasor([repaid]), blockTime: 1 },
        { logs: inKasor([settled(CARD_A, PLAYER, 21_000_000n, 10_900_000n)]), blockTime: 2 },
        { logs: inKasor([settled(CARD_A, PLAYER, 21_000_000n, 10_900_000n)]), blockTime: 3 },
      ],
      PLAYER,
    );
    expect(sales.map((s) => s.card)).toEqual([CARD_A]);
  });

  it("keeps the price and what the Player received for a sale that repaid a Loan, per wallet", () => {
    const data = new Map<string, string>();
    const store = {
      getItem: (k: string) => data.get(k) ?? null,
      setItem: (k: string, v: string) => void data.set(k, v),
    };
    recordSold(store, PLAYER, { card: CARD_A, name: "Luffy", refund: "26890000", price: "51000000", at: 5 });
    recordSold(store, PLAYER, {
      card: CARD_B,
      name: "Pikachu",
      refund: "107000000",
      at: 6,
      signature: "SIG-P",
    });
    expect(readSold(store, PLAYER)[0].signature).toBe("SIG-P");
    expect(readSold(store, PLAYER).map((r) => [r.card, r.price, r.refund])).toEqual([
      [CARD_B, undefined, "107000000"],
      [CARD_A, "51000000", "26890000"],
    ]);
    expect(readSold(store, OTHER)).toEqual([]);
  });

  it("never says No Cards yet while a share is waiting in Collect or a sold Card is listed", () => {
    expect(showsNoCards({ cards: 0, sold: 0, claimable: 0n })).toBe(true);
    expect(showsNoCards({ cards: 0, sold: 0, claimable: 12_900_000n })).toBe(false);
    expect(showsNoCards({ cards: 0, sold: 2, claimable: 0n })).toBe(false);
    expect(showsNoCards({ cards: 1, sold: 0, claimable: 0n })).toBe(false);
  });
});

describe("reading the Bot's sales from the chain survives a rate-limited RPC", () => {
  const sig = (n: number) => ({ signature: `S${n}`, err: null, blockTime: 1_795_000_000 + n });

  it("keeps the sales read before the RPC refused a read, instead of listing nothing", async () => {
    const logs: Record<string, string[]> = {
      S1: inKasor([settled(CARD_A, PLAYER, 21_000_000n, 10_900_000n)]),
      S2: inKasor([settled(CARD_B, PLAYER, 22_000_000n, 11_900_000n)]),
    };
    const sales = await fetchSalesOnChain(PLAYER as never, {
      listSignatures: async () => [sig(1), sig(2), sig(3)],
      readLogs: each(async (s) => {
        const found = logs[s];
        if (!found) throw new Error("HTTP error (429): Too Many Requests");
        return found;
      }),
    });
    expect(sales.map((s) => s.card)).toEqual([CARD_A, CARD_B]);
  });

  it("reads the transactions in batches of eight, the RPC proxy's most calls in one request", async () => {
    const batches: number[] = [];
    const sales = await fetchSalesOnChain(PLAYER as never, {
      listSignatures: async () => Array.from({ length: 20 }, (_, i) => sig(i)),
      readLogs: async (signatures) => {
        batches.push(signatures.length);
        return signatures.map((s) =>
          s === "S3" ? inKasor([settled(CARD_A, PLAYER, 21_000_000n, 10_900_000n)]) : [],
        );
      },
    });
    expect(batches).toEqual([8, 8, 4]);
    expect(sales.map((s) => s.card)).toEqual([CARD_A]);
  });

  it("lists nothing, without failing, when the signatures cannot be listed", async () => {
    const sales = await fetchSalesOnChain(PLAYER as never, {
      listSignatures: async () => {
        throw new Error("rpc down");
      },
      readLogs: each(async () => []),
    });
    expect(sales).toEqual([]);
  });

  it("skips a failed transaction", async () => {
    const sales = await fetchSalesOnChain(PLAYER as never, {
      listSignatures: async () => [{ ...sig(1), err: { InstructionError: 1 } }, sig(2)],
      readLogs: each(async () => inKasor([settled(CARD_A, PLAYER, 21_000_000n, 10_900_000n)])),
    });
    expect(sales).toHaveLength(1);
  });
});
