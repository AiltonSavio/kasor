// Does a $25 Pack's composed payment (a Jupiter swap in front, then the vault's memo and transfer) fit one transaction?
// Read-only against live mainnet routes: a quote and its instructions for a wallet made here, Jupiter's lookup tables,
// and a payment shaped like the vault's own. Nothing is reserved, signed or sent.
//   [MAINNET_RPC_URL=<a mainnet RPC>] [ONLY=bonk,sol] NEXT_PUBLIC_NETWORK=mainnet pnpm exec tsx scripts/check-composed-pack-size.ts
// It reports, per token, the route cap that fit and the transaction's size, or that the swap keeps two approvals.

import {
  AccountRole,
  type Address,
  address,
  appendTransactionMessageInstructions,
  type Blockhash,
  compileTransaction,
  createTransactionMessage,
  generateKeyPairSigner,
  getTransactionEncoder,
  type Instruction,
  pipe,
  setTransactionMessageFeePayer,
  setTransactionMessageLifetimeUsingBlockhash,
} from "@solana/kit";
import { findAssociatedTokenPda, TOKEN_PROGRAM_ADDRESS } from "@solana-program/token";
import { composePackPayment } from "../src/lib/composedPayment";
import { parseLookupTable } from "../src/lib/lookupTable";
import { fitSwap, SwapTooLarge } from "../src/lib/swapFit";
import { quoteBuy, quoteSwap, SwapRefused, swapInstructions } from "../src/lib/tokenSwap";

const RPC = process.env.MAINNET_RPC_URL ?? "https://api.mainnet-beta.solana.com";
const USDC = address("EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v");
const PRICE = 25_000_000n;
const BLOCKHASH = "3oEXRJPtoJbfxHgPPx7A1XAH38auGd7GdE2spxMprhNr" as Blockhash;

const TOKENS: [name: string, mint: string][] = [
  ["SOL", "So11111111111111111111111111111111111111112"],
  ["Bonk", "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263"],
  ["JUP", "JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN"],
  ["PYUSD (Token-2022)", "2b1kV6DkPAnxd5ixfnxCpjxmKwqjjaYmCZfHsFu24GXo"],
  ["TWO (pump.fun, migrated)", "7jHGjfwer6d7eMjvPuHJdxpRxsQk7TDZ7BxVyHEFpump"],
  ["MIHAO (Token-2022, pump.fun)", "4CxjZyMNoF1p6eXHXHv1TWpS2X47CuUmLwtGe18spump"],
  ["DUO (pump.fun, on its curve)", "2hDtyfxPKrZgg9LwnM4GjNz5RNCSP2AhUJesDE9Qpump"],
];
const only = process.env.ONLY?.toLowerCase().split(",");

const player = await generateKeyPairSigner();
const vault = await generateKeyPairSigner();
const treasury = (await generateKeyPairSigner()).address;
const [source] = await findAssociatedTokenPda({
  owner: player.address,
  tokenProgram: TOKEN_PROGRAM_ADDRESS,
  mint: USDC,
});

/** A payment shaped like the vault's: compute limit, a memo of its length, the transfer, compute price. */
function issuedShape(): Uint8Array {
  const transfer = new Uint8Array(10);
  transfer[0] = 12;
  new DataView(transfer.buffer).setBigUint64(1, PRICE, true);
  transfer[9] = 6;
  const budget = address("ComputeBudget111111111111111111111111111111");
  const instructions: Instruction[] = [
    { programAddress: budget, data: Uint8Array.from([2, 0x80, 0x38, 1, 0]) },
    {
      programAddress: address("MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr"),
      data: new TextEncoder().encode(`cc-11111111-2222-4333-8444-555555555555:open:v22585:${"c".repeat(65)}`),
    },
    {
      programAddress: TOKEN_PROGRAM_ADDRESS,
      data: transfer,
      accounts: [
        { address: source, role: AccountRole.WRITABLE },
        { address: USDC, role: AccountRole.READONLY },
        { address: treasury, role: AccountRole.WRITABLE },
        { address: player.address, role: AccountRole.READONLY_SIGNER },
        { address: player.address, role: AccountRole.READONLY_SIGNER },
      ],
    },
    { programAddress: budget, data: Uint8Array.from([3, 0x20, 0x4e, 0, 0, 0, 0, 0, 0]) },
  ];
  const message = pipe(
    createTransactionMessage({ version: "legacy" }),
    (m) => setTransactionMessageFeePayer(vault.address, m),
    (m) => setTransactionMessageLifetimeUsingBlockhash({ blockhash: BLOCKHASH, lastValidBlockHeight: 1n }, m),
    (m) => appendTransactionMessageInstructions(instructions, m),
  );
  return new Uint8Array(getTransactionEncoder().encode(compileTransaction(message)));
}

async function tablesOf(tables: Address[]): Promise<Record<Address, Address[]>> {
  if (!tables.length) return {};
  const res = await fetch(RPC, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "getMultipleAccounts",
      params: [tables, { encoding: "base64" }],
    }),
  });
  const { result } = (await res.json()) as { result: { value: ({ data: [string, string] } | null)[] } };
  return Object.fromEntries(
    tables.map((table, i) => {
      const data = result.value[i]?.data[0];
      return [table, data ? parseLookupTable(new Uint8Array(Buffer.from(data, "base64"))) : []];
    }),
  );
}

const issued = issuedShape();
let fit = 0;
let asked = 0;
for (const [name, mint] of TOKENS) {
  if (only && !only.some((word) => name.toLowerCase().includes(word))) continue;
  asked++;
  let cap: number | undefined;
  try {
    // What $25 of USDC buys of it stands for the verdict's estimate, which sizes an exact-in swap.
    const estimate = (await quoteBuy({ outputMint: mint, usdc: PRICE })).outAmount;
    const { bytes } = await fitSwap("the Pack", {
      quote: (maxAccounts: number) => {
        cap = maxAccounts;
        return quoteSwap({ inputMint: mint, spendable: 2n ** 62n, short: PRICE, estimate, maxAccounts });
      },
      build: async (quote) => {
        const swap = await swapInstructions(quote, player.address, undefined, false);
        return composePackPayment({
          issued,
          player: player.address,
          front: swap.instructions,
          computeUnits: swap.computeUnits,
          unitPrice: swap.unitPrice,
          lookupTables: await tablesOf(swap.tables),
          blockhash: BLOCKHASH,
        });
      },
    });
    fit++;
    console.log(`ONE  ${name}: ${bytes.length} bytes of 1232 at route cap ${cap}`);
  } catch (error) {
    if (error instanceof SwapTooLarge) console.log(`TWO  ${name}: no route of caps 40, 30, 24 fits`);
    else if (error instanceof SwapRefused) console.log(`NONE ${name}: ${error.message}`);
    else throw error;
  }
  await new Promise((r) => setTimeout(r, 1500));
}
console.log(`${fit} of ${asked} tokens pay a $25 Pack in one approval`);
