import { address, getBase64Encoder } from "@solana/kit";
import { describe, expect, it } from "vitest";
import { decodePmMarket, getPmClaimWinningsInstruction, getPmSwapInstructions } from "../src";

/** The devnet market of ticket 39's runs, as `getAccountInfo` returned it on 2026-11-30 (443 bytes, base64). */
const MARKET = address("4x4LvrBgN4PWoXWqnmgtMZFSAb8SivsmnoN4S4godmFy");
const PLAYER = address("8i7n5GDMs5Kwvznh9XS5AKP84MoqArscY9vBFgNuGBcM");

const hex = (bytes: Uint8Array | ReadonlyUint8Array) => Buffer.from(bytes).toString("hex");
type ReadonlyUint8Array = { readonly [n: number]: number; readonly length: number };

async function marketAccount() {
  const { MARKET_4X4L_BASE64 } = await import("./fixtures/pmMarket");
  return decodePmMarket(MARKET, new Uint8Array(getBase64Encoder().encode(MARKET_4X4L_BASE64)));
}

describe("a Kasor pm-AMM market read from its account", () => {
  it("names its creator, mints, vault, close and result", async () => {
    const market = await marketAccount();
    expect(market).toMatchObject({
      address: MARKET,
      authority: "BVrvVxpEEfYDNmHfNofvzJGUYxDZepzr1aefzdVEbRAn",
      collateralMint: "Gh9ZwEmdLJ8DscKNTkTqPbNwLNNBjuSzaG9Vp2KGtKJr",
      yesMint: "HXwJf69rcXr4jB7Csk4CxP1hvnVcTfuC9GLvKPSDSvtA",
      noMint: "2WEVtidcgy98j6eh87N1FvNkv2PdAY5d23bp2nEGKFKs",
      vault: "3YRryJNkeUcVVxW3yd5s21NWCkmENZVHXriKVY4FrKuB",
      group: "11111111111111111111111111111111",
      endTs: 1_796_110_582n,
      resolved: false,
      winningSide: 0,
    });
  });

  it("refuses an account that is not a Market", () => {
    expect(() => decodePmMarket(MARKET, new Uint8Array(443))).toThrow(/not a pm-AMM market/);
  });
});

describe("the swap a Loan's USDC buys", () => {
  it("is the instruction devnet ran for 5 USDC of NO (signature 42Kv6MGV…)", async () => {
    const market = await marketAccount();
    const [swap] = await getPmSwapInstructions({
      player: PLAYER,
      market,
      side: "no",
      amountIn: 5_000_000n,
      minOutput: 10_229_864n,
      create: { yes: false, no: false },
    });
    expect(swap?.programAddress).toBe("GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y");
    expect(hex(swap?.data as Uint8Array)).toBe("f8c69e91e17587c801404b4c000000000068189c0000000000");
    expect(swap?.accounts?.map((a) => a.address)).toEqual([
      PLAYER,
      MARKET,
      "Gh9ZwEmdLJ8DscKNTkTqPbNwLNNBjuSzaG9Vp2KGtKJr",
      "HXwJf69rcXr4jB7Csk4CxP1hvnVcTfuC9GLvKPSDSvtA",
      "2WEVtidcgy98j6eh87N1FvNkv2PdAY5d23bp2nEGKFKs",
      "3YRryJNkeUcVVxW3yd5s21NWCkmENZVHXriKVY4FrKuB",
      "GLxt9a6FYNnPdMFhhdtf3iS1wv5RZgiKC7djAKLyGKm1",
      "G8NFos981GLTeYjfa6eogb39upssn2Dcnyf1Sj1aDEfK",
      "GNNyLVsXvS48MuMPJvGaYaoianckYX3gXy6E8xpHiPr3",
      "HaW2CUSWy5SAA4vrLy42uSXwuYWVovKeA8gPqcZSPntC",
      "7LaEbekYPhoWigQqsnPQe932UysHDf61EdvHYEznMJSn",
      "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA",
    ]);
  });

  it("first creates the Player's YES and NO token accounts that are missing, as devnet did", async () => {
    const market = await marketAccount();
    const instructions = await getPmSwapInstructions({
      player: PLAYER,
      market,
      side: "yes",
      amountIn: 1n,
      minOutput: 1n,
      create: { yes: true, no: true },
    });
    expect(instructions.map((i) => i.programAddress)).toEqual([
      "ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL",
      "ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL",
      "GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y",
    ]);
    expect(instructions[0]?.accounts?.map((a) => a.address)).toEqual([
      PLAYER,
      "G8NFos981GLTeYjfa6eogb39upssn2Dcnyf1Sj1aDEfK",
      PLAYER,
      "HXwJf69rcXr4jB7Csk4CxP1hvnVcTfuC9GLvKPSDSvtA",
      "11111111111111111111111111111111",
      "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA",
    ]);
    expect(hex(instructions[0]?.data as Uint8Array)).toBe("01");
    expect(instructions[1]?.accounts?.[1]?.address).toBe("GNNyLVsXvS48MuMPJvGaYaoianckYX3gXy6E8xpHiPr3");
  });

  it("is refused for the market's own creator, whose fee account the swap leaves out", async () => {
    const market = await marketAccount();
    await expect(
      getPmSwapInstructions({
        player: market.authority,
        market,
        side: "yes",
        amountIn: 1n,
        minOutput: 1n,
        create: { yes: false, no: false },
      }),
    ).rejects.toThrow(/creator/);
  });
});

describe("the winnings a resolved market pays", () => {
  it("claims the whole winning balance into the Player's USDC account", async () => {
    const market = await marketAccount();
    const claim = await getPmClaimWinningsInstruction({ player: PLAYER, market, amount: 9_510_419n });
    // claim_winnings' discriminator from the program's IDL, then the amount as a little-endian u64
    expect(hex(claim.data as Uint8Array)).toBe("a1d7183b0eecf2dd131e910000000000");
    expect(claim.accounts?.map((a) => a.address)).toEqual([
      PLAYER,
      MARKET,
      "Gh9ZwEmdLJ8DscKNTkTqPbNwLNNBjuSzaG9Vp2KGtKJr",
      "HXwJf69rcXr4jB7Csk4CxP1hvnVcTfuC9GLvKPSDSvtA",
      "2WEVtidcgy98j6eh87N1FvNkv2PdAY5d23bp2nEGKFKs",
      "3YRryJNkeUcVVxW3yd5s21NWCkmENZVHXriKVY4FrKuB",
      "G8NFos981GLTeYjfa6eogb39upssn2Dcnyf1Sj1aDEfK",
      "GNNyLVsXvS48MuMPJvGaYaoianckYX3gXy6E8xpHiPr3",
      "GLxt9a6FYNnPdMFhhdtf3iS1wv5RZgiKC7djAKLyGKm1",
      "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA",
    ]);
  });
});
