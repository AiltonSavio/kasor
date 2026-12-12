import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { swapFromTransaction } from "@/server/checkout/sale";

const USDC = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
const SOL = "So11111111111111111111111111111111111111112";
const recorded = (name: string) =>
  JSON.parse(readFileSync(new URL(`./fixtures/checkout/${name}.json`, import.meta.url), "utf8")) as {
    wallet: string;
    result: unknown;
  };

describe("reading a swap of USDC into the app's deposit token", () => {
  it("reads a mainnet Jupiter swap of 0.030348 USDC into native SOL: 509,692 lamports with the 5,000 fee added back", () => {
    // `3N1A346B…sYTQKtjX`, finalized on mainnet; Jupiter unwrapped the SOL, so no wrapped-SOL balance is left.
    const { wallet, result } = recorded("mainnet-usdc-sol-swap");
    expect(swapFromTransaction(result, { wallet, mint: SOL, usdcMint: USDC })).toEqual({
      failed: false,
      signers: [wallet],
      usdcChange: -30_348n,
      received: 509_692n,
      decimals: 9,
      blockTime: expect.any(Number),
      slot: 479_900_920n,
    });
  });

  it("reads none of another token in it", () => {
    const { wallet, result } = recorded("mainnet-usdc-sol-swap");
    const mihao = "4CxjZyMNoF1p6eXHXHv1TWpS2X47CuUmLwtGe18spump";
    expect(swapFromTransaction(result, { wallet, mint: mihao, usdcMint: USDC })).toMatchObject({
      usdcChange: -30_348n,
      received: 0n,
    });
  });

  it("reads a version 1 transaction, which mainnet now carries: a swap the other way, SOL into 408 base units of USDC", () => {
    const { wallet, result } = recorded("mainnet-v1-sol-usdc-swap");
    expect(swapFromTransaction(result, { wallet, mint: SOL, usdcMint: USDC })).toMatchObject({
      failed: false,
      signers: [wallet],
      usdcChange: 408n,
      received: -1_145n,
    });
  });

  it("reads nothing from an empty answer", () => {
    expect(swapFromTransaction(null, { wallet: SOL, mint: SOL, usdcMint: USDC })).toBeUndefined();
  });
});

it("measures the wallet's net gain across accounts and never treats a missing opening balance as zero", () => {
  const wallet = "Ana";
  const of = { wallet, mint: "FROG", usdcMint: USDC };
  const row = (mint: string, amount: string, owner = wallet) => ({
    mint,
    owner,
    uiTokenAmount: { amount, decimals: 6 },
  });
  const before = [row(USDC, "45000000"), row("FROG", "9007199254740993"), row("FROG", "80000")];
  const after = [
    row(USDC, "14000000"),
    row("FROG", "9007199254762193"),
    row("FROG", "100000"),
    row("FROG", "250000", "Ben"),
  ];
  const read = (pre: unknown[], post: unknown[]) =>
    swapFromTransaction(
      {
        slot: 760,
        blockTime: 1800000120,
        transaction: { message: { accountKeys: [wallet], header: { numRequiredSignatures: 1 } } },
        meta: { err: null, preTokenBalances: pre, postTokenBalances: post },
      },
      of,
    );
  expect(read(before, after)).toMatchObject({ usdcChange: -31000000n, received: 41200n, decimals: 6 });
  expect(
    read([{ ...before[1], uiTokenAmount: { decimals: 6 } }, ...before.slice(2), before[0]], after),
  ).toBeUndefined();
  expect(read(before, [after[0], row("FROG", "bad")])).toBeUndefined();
  expect(
    read(before, [...after, { mint: "FROG", owner: wallet, uiTokenAmount: { amount: "5", decimals: 9 } }]),
  ).toBeUndefined();
});
