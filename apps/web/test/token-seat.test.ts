import { JOIN_SPLIT_DISCRIMINATOR, KASOR_PROGRAM_ADDRESS } from "@kasor/sdk";
import {
  AccountRole,
  type Address,
  address,
  blockhash,
  getAddressDecoder,
  getCompiledTransactionMessageDecoder,
  getTransactionDecoder,
  type Instruction,
} from "@solana/kit";
import { describe, expect, it, vi } from "vitest";
import { JOIN_SPLIT_UNITS, prepareSwapSeat, swapSeatBytes } from "../src/lib/packSplit/tokenSeat";
import { type SwapInstructions, type SwapQuote, SwapRefused } from "../src/lib/tokenSwap";
import { TransactionTooLarge } from "../src/lib/txs";
import { gradeSplit } from "./fixtures/pack-split";

const CARLA = getAddressDecoder().decode(new Uint8Array(32).fill(200));
const COMPUTE_BUDGET = "ComputeBudget111111111111111111111111111111";
const JUPITER = address("JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4");
const BLOCKHASH = { blockhash: blockhash("11111111111111111111111111111111"), lastValidBlockHeight: 99n };

// Ben's split on a $25 pack: Carla takes the $6.95 answer with BONK, holding no USDC.
const split = gradeSplit({
  address: getAddressDecoder().decode(new Uint8Array(32).fill(150)),
  answers: [
    { label: "Common", price: "4820000", refunded: false },
    { label: "Uncommon", price: "6950000", refunded: false },
    { label: "Rare", price: "6730000", refunded: false },
    { label: "Epic", price: "6500000", refunded: false },
  ],
});
const quote = { mode: "ExactOut", spendMax: 1n, receiveMin: 6_950_000n, impact: 0, raw: {} } as SwapQuote;

/** A Jupiter swap that names `accounts` distinct accounts, none in a lookup table. */
function swapOf(accounts: number, computeUnits = 180_000): SwapInstructions {
  const ix: Instruction = {
    programAddress: JUPITER,
    accounts: [
      { address: CARLA, role: AccountRole.WRITABLE_SIGNER },
      ...Array.from({ length: accounts }, (_, i) => ({
        address: getAddressDecoder().decode(new Uint8Array(32).fill(i + 1)),
        role: AccountRole.WRITABLE,
      })),
    ],
    data: new Uint8Array(40),
  };
  return { instructions: [ix], computeUnits, unitPrice: 5_000n, tables: [] };
}

const deps = (swap: SwapInstructions) => ({
  swap: vi.fn(async () => swap),
  tables: vi.fn(async () => ({})),
  blockhash: async () => BLOCKHASH,
});

function decode(bytes: Uint8Array) {
  const tx = getTransactionDecoder().decode(bytes);
  const message = getCompiledTransactionMessageDecoder().decode(tx.messageBytes);
  if (message.version === 1) throw new Error("expected a version 0 message");
  const keys = message.staticAccounts;
  return message.instructions.map((ix) => ({
    program: keys[ix.programAddressIndex] as Address,
    data: ix.data ?? new Uint8Array(),
  }));
}

describe("a seat paid with a token: the swap, then join_split, in one transaction", () => {
  it("sends the swap first and the seat last, paying the answer's own USDC price", async () => {
    const bytes = await swapSeatBytes({ split, answer: 1, player: CARLA, quote }, deps(swapOf(12)));
    const ixs = decode(bytes);
    expect(ixs.map((ix) => ix.program)).toEqual([
      COMPUTE_BUDGET,
      COMPUTE_BUDGET,
      JUPITER,
      KASOR_PROGRAM_ADDRESS,
    ]);
    const join = ixs[3]?.data ?? new Uint8Array();
    expect([...join.slice(0, 8)]).toEqual([...JOIN_SPLIT_DISCRIMINATOR]);
    expect(join[8]).toBe(1);
    expect(new DataView(join.buffer, join.byteOffset + 9, 8).getBigUint64(0, true)).toBe(6_950_000n);
  });

  it("budgets the swap's measured units plus the seat's", async () => {
    const ixs = decode(
      await swapSeatBytes({ split, answer: 1, player: CARLA, quote }, deps(swapOf(12, 180_000))),
    );
    const limit = ixs[0]?.data ?? new Uint8Array();
    expect(limit[0]).toBe(2);
    expect(new DataView(limit.buffer, limit.byteOffset + 1, 4).getUint32(0, true)).toBe(
      180_000 + JOIN_SPLIT_UNITS,
    );
  });

  it("refuses to build one over the 1,232-byte limit, so the route can be asked again with fewer accounts", async () => {
    await expect(
      swapSeatBytes({ split, answer: 1, player: CARLA, quote }, deps(swapOf(40))),
    ).rejects.toBeInstanceOf(TransactionTooLarge);
  });

  it("refuses an answer the split does not have before anything is asked", async () => {
    const d = deps(swapOf(12));
    await expect(swapSeatBytes({ split, answer: 7, player: CARLA, quote }, d)).rejects.toThrow(
      "This split has no such answer.",
    );
    expect(d.swap).not.toHaveBeenCalled();
  });
});

describe("prepareSwapSeat: a route that fits beside the seat", () => {
  const input = { split, answer: 1, player: CARLA };

  it("builds the widest route that fits, on one blockhash it reports", async () => {
    const caps: number[] = [];
    const prepared = await prepareSwapSeat(input, {
      quote: async (cap) => {
        caps.push(cap);
        return quote;
      },
      build: async () => new Uint8Array(900),
      blockhash: async () => BLOCKHASH,
    });
    expect(prepared).toEqual({ bytes: new Uint8Array(900), lastValidBlockHeight: 99n });
    expect(caps).toEqual([40]);
  });

  it("asks Jupiter again with fewer accounts while the seat does not fit, then says so", async () => {
    const caps: number[] = [];
    await expect(
      prepareSwapSeat(input, {
        quote: async (cap) => {
          caps.push(cap);
          return quote;
        },
        build: async () => {
          throw new TransactionTooLarge();
        },
        blockhash: async () => BLOCKHASH,
      }),
    ).rejects.toThrow(new SwapRefused("Its swap is too large to send with the seat. Pick another token."));
    expect(caps).toEqual([40, 30, 24]);
  });
});
