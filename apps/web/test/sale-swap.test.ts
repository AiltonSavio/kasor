import {
  AccountRole,
  type Address,
  address,
  type Blockhash,
  generateKeyPairSigner,
  getCompiledTransactionMessageDecoder,
  getTransactionDecoder,
  type Instruction,
} from "@solana/kit";
import { describe, expect, it } from "vitest";
import { NETWORKS } from "@/lib/config";
import {
  parseSaleQuote,
  SALE_TABLE_ENTRIES,
  type SaleQuote,
  type SaleSwapDeps,
  SaleSwapUnfit,
  saleSwapBytes,
} from "@/lib/saleSwap";
import { SwapRefused } from "@/lib/tokenSwap";

const USDC = NETWORKS.mainnet.usdcMint;
const BONK = "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263";
const CARD = address("97nxKhmvVzGKsUR9EyknyY97DmfQ4JHbRamdVHxqeHcf");
const CC = "CcBuyM7sDhedBGLZxivBvgZVdqzrQAG66KYHgnTTEpLF";
const CORE = "CoREENxT6tW1HoK8ypY1SxRMZTcVPm7R94rH4PZNhX7d";
const ED25519 = "Ed25519SigVerify111111111111111111111111111";
const JUPITER = address("JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4");
const BLOCKHASH = "4uQeVj5tqViQh7yWWGStvkEG1Zmhx6uasJtWCJziofM" as Blockhash;
const NOW = 1_800_000_000;

/** The Quote mainnet answered for a winner's Card on 2026-12-14, its signature bytes replaced. */
const quoteBody = (over: Record<string, unknown> = {}) => ({
  success: true,
  refundAmount: 26_350_000,
  quote: {
    ed25519Instruction: { programId: ED25519, keys: [], data: Buffer.alloc(144, 7).toString("base64") },
    quoteMarker: "E9p5LCr4rk1ctyUZ1hqvqbxgy1soueHKpT7m66V8Bi3H",
    quoteId: "10172454",
    price: "26350000",
    expiresAt: NOW + 600,
    paymentMint: USDC,
    destinationOwner: "Low6UekJP3QrFVMfNRTL8CPK2SiGFhvp57sgF2pkmVu",
    ccProgram: CC,
    memo: "cc-7a639091-efb7-43f4-ae2d-97ef1cf193e6:buyback",
    standard: "core",
    treasury: "9ZSgA3PMjeAU8K6CWzgJ8oDnhZwwSgHZu6KP3X95t7Jq",
    rentVault: "HypwMQDGznHy2h3mTwkTAViCnT11TxAFti1dpWeV4Vyk",
    tokenProgram: "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA",
    ...over,
  },
});
const QUOTE: SaleQuote = parseSaleQuote(200, quoteBody(), { network: "mainnet", now: NOW });

/** A swap as Jupiter hands its instructions back: `accounts` distinct addresses, none of them in any table. */
async function swapOf(accounts: number) {
  const keys = await Promise.all(Array.from({ length: accounts }, () => generateKeyPairSigner()));
  const instruction: Instruction = {
    programAddress: JUPITER,
    accounts: keys.map((k) => ({ address: k.address, role: AccountRole.WRITABLE })),
    data: new Uint8Array(40),
  };
  return { instructions: [instruction], computeUnits: 1_400_000, unitPrice: 5_000n, tables: [] };
}

async function world(over: Partial<SaleSwapDeps> = {}) {
  const seller = (await generateKeyPairSigner()).address;
  const asked: (number | undefined)[] = [];
  const deps: SaleSwapDeps = {
    network: "mainnet",
    now: () => NOW,
    saleQuote: async () => QUOTE,
    quoteBuy: async ({ usdc, maxAccounts }) => {
      asked.push(maxAccounts);
      return {
        mode: "ExactIn",
        spendMax: usdc,
        receiveMin: 990n,
        outAmount: 1_000n,
        impact: 0.001,
        raw: { maxAccounts },
      };
    },
    swapInstructions: async () => swapOf(4),
    tables: async () => ({}),
    saleTable: undefined,
    blockhash: async () => ({ blockhash: BLOCKHASH, lastValidBlockHeight: 500n }),
    ...over,
  };
  return { seller, deps, asked };
}

function read(bytes: Uint8Array) {
  const tx = getTransactionDecoder().decode(bytes);
  const message = getCompiledTransactionMessageDecoder().decode(tx.messageBytes);
  if (message.version !== 0) throw new Error("a version 0 message was expected");
  return {
    signers: Object.keys(tx.signatures),
    programs: message.instructions.map((ix) => message.staticAccounts[ix.programAddressIndex]),
    instructions: message.instructions,
    statics: message.staticAccounts,
    lookups: message.addressTableLookups ?? [],
  };
}

describe("a Card's sale and the swap of its USDC, one transaction", () => {
  it("puts the swap behind the sale, with the seller its only signer", async () => {
    const { seller, deps } = await world();
    const built = await saleSwapBytes({ card: CARD, seller, mint: BONK }, deps);
    const tx = read(built.bytes);
    expect(tx.signers).toEqual([seller]);
    expect(tx.programs).toEqual([
      "ComputeBudget111111111111111111111111111111",
      "ComputeBudget111111111111111111111111111111",
      ED25519,
      "ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL",
      CORE,
      CC,
      JUPITER,
    ]);
    expect(built.bytes.length).toBeLessThanOrEqual(1232);
    expect(built).toMatchObject({
      sale: 26_350_000n,
      lastValidBlockHeight: 500n,
      minOut: 990n,
      outAmount: 1_000n,
    });
  });

  it("swaps exactly what the Quote pays", async () => {
    const swapped: bigint[] = [];
    const { seller, deps } = await world();
    await saleSwapBytes(
      { card: CARD, seller, mint: BONK },
      {
        ...deps,
        quoteBuy: (q) => {
          swapped.push(q.usdc);
          return deps.quoteBuy(q);
        },
      },
    );
    expect(swapped).toEqual([26_350_000n]);
  });

  it("names the Quote's price, id, expiry and memo to Collector Crypt's program", async () => {
    const { seller, deps } = await world();
    const tx = read((await saleSwapBytes({ card: CARD, seller, mint: BONK }, deps)).bytes);
    const data = Buffer.from(tx.instructions[5]?.data ?? []);
    expect([...data.subarray(0, 8)]).toEqual([196, 1, 233, 204, 98, 232, 22, 54]);
    expect(data.readBigUInt64LE(8)).toBe(26_350_000n);
    expect(data.readBigUInt64LE(16)).toBe(10_172_454n);
    expect(data.readBigInt64LE(24)).toBe(BigInt(NOW + 600));
    expect(data.subarray(36).toString()).toBe(QUOTE.memo);
    expect(data.readUInt32LE(32)).toBe(QUOTE.memo.length);
    // the Quote's own signature check, byte for byte
    expect(Buffer.from(tx.instructions[2]?.data ?? []).equals(Buffer.alloc(144, 7))).toBe(true);
  });

  it("tries a narrower route when the widest does not fit, and says so when none does", async () => {
    const wide = await world();
    const fits = await saleSwapBytes(
      { card: CARD, seller: wide.seller, mint: BONK },
      {
        ...wide.deps,
        swapInstructions: async (quote) =>
          swapOf((quote.raw as { maxAccounts?: number }).maxAccounts ? 3 : 30),
      },
    );
    expect(wide.asked.slice(0, 2)).toEqual([undefined, 40]);
    expect(fits.bytes.length).toBeLessThanOrEqual(1232);

    const none = await world({ swapInstructions: async () => swapOf(30) });
    await expect(
      saleSwapBytes({ card: CARD, seller: none.seller, mint: BONK }, none.deps),
    ).rejects.toBeInstanceOf(SaleSwapUnfit);
  });

  it("fits a wider route once Kasor's sale table carries the sale's fixed accounts", async () => {
    const table = address("KasorSa1eTab1e11111111111111111111111111111");
    const bare = await world({ swapInstructions: async () => swapOf(9) });
    await expect(
      saleSwapBytes({ card: CARD, seller: bare.seller, mint: BONK }, bare.deps),
    ).rejects.toBeInstanceOf(SaleSwapUnfit);
    const tabled = await world({
      swapInstructions: async () => swapOf(9),
      saleTable: table,
      tables: async (asked) =>
        Object.fromEntries(asked.map((t) => [t, SALE_TABLE_ENTRIES.mainnet])) as Record<Address, Address[]>,
    });
    const built = await saleSwapBytes({ card: CARD, seller: tabled.seller, mint: BONK }, tabled.deps);
    expect(read(built.bytes).lookups.map((l) => l.lookupTableAddress)).toEqual([table]);
  });

  it("is not built for a Card of another standard: its sale stays Collector Crypt's own", async () => {
    const { seller, deps } = await world({
      saleQuote: async () =>
        parseSaleQuote(200, quoteBody({ standard: "pnft" }), { network: "mainnet", now: NOW }),
    });
    await expect(saleSwapBytes({ card: CARD, seller, mint: BONK }, deps)).rejects.toBeInstanceOf(
      SaleSwapUnfit,
    );
  });

  it("passes on that no route buys the token: that is not a question of size", async () => {
    const { seller, deps } = await world({
      quoteBuy: async () => {
        throw new SwapRefused("No swap route can buy it with USDC right now.");
      },
    });
    const error = await saleSwapBytes({ card: CARD, seller, mint: BONK }, deps).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(SwapRefused);
    expect(error).not.toBeInstanceOf(SaleSwapUnfit);
  });

  it("refuses a swap that asks for another signer", async () => {
    const other = (await generateKeyPairSigner()).address;
    const { seller, deps } = await world({
      swapInstructions: async () => ({
        ...(await swapOf(2)),
        instructions: [
          { programAddress: JUPITER, accounts: [{ address: other, role: AccountRole.READONLY_SIGNER }] },
        ],
      }),
    });
    await expect(saleSwapBytes({ card: CARD, seller, mint: BONK }, deps)).rejects.toBeInstanceOf(SwapRefused);
  });
});

describe("a Quote for a sale Kasor builds", () => {
  const parse = (over: Record<string, unknown>) =>
    parseSaleQuote(200, quoteBody(over), { network: "mainnet", now: NOW });

  it.each([
    ["pays in another mint", { paymentMint: BONK }],
    ["names another program", { ccProgram: JUPITER }],
    ["names another token program", { tokenProgram: "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb" }],
    ["is checked by another program", { ed25519Instruction: { programId: JUPITER, data: "AA==" } }],
    ["pays nothing", { price: "0" }],
    ["runs out within the minute", { expiresAt: NOW + 30 }],
    ["lacks its treasury", { treasury: undefined }],
  ])("is refused when it %s", (_, over) => {
    expect(() => parse(over)).toThrow();
  });
});
