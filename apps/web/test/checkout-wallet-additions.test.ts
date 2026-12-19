import {
  AccountRole,
  type Address,
  appendTransactionMessageInstructions,
  type Blockhash,
  compileTransaction,
  compressTransactionMessageUsingAddressLookupTables,
  createTransactionMessage,
  getAddressEncoder,
  getTransactionEncoder,
  type Instruction,
  pipe,
  setTransactionMessageFeePayer,
  setTransactionMessageLifetimeUsingBlockhash,
} from "@solana/kit";
import { expect, it } from "vitest";
import { computeBudgetInstruction } from "@/lib/tokenSwap";
import { LIGHTHOUSE, walletAdditions } from "@/server/checkout/walletAdditions";
import { MEMO, newPlayer, SYSTEM } from "./support/packs";

const hex = (text: string) => Uint8Array.from(Buffer.from(text, "hex"));

/**
 * The three instructions a phone wallet appended to a mainnet swap, byte for byte except the owner each token
 * assertion names: the wallet keeps its SOL and its owner, and each token account keeps its amount and its owner.
 */
function guards(wallet: Address, usdc: Address, token: Address): Instruction[] {
  const owner = Buffer.from(getAddressEncoder().encode(wallet)).toString("hex");
  const tokenAccount = (amount: string) =>
    hex(`0a05060802${amount}04030000060000000000000000000001${owner}00070000`);
  return [
    {
      programAddress: LIGHTHOUSE as Address,
      accounts: [{ address: wallet, role: AccountRole.READONLY }],
      data: hex("06050300ac434f01000000000403000001000000000000000000"),
    },
    {
      programAddress: LIGHTHOUSE as Address,
      accounts: [{ address: usdc, role: AccountRole.READONLY }],
      data: tokenAccount("5e40260100000000"),
    },
    {
      programAddress: LIGHTHOUSE as Address,
      accounts: [{ address: token, role: AccountRole.READONLY }],
      data: tokenAccount("fba40b0000000000"),
    },
  ];
}

async function sale() {
  const [wallet, usdc, token, program, vault, stranger, table] = (
    await Promise.all(Array.from({ length: 7 }, newPlayer))
  ).map((p) => p.address);
  const issuedInstructions: Instruction[] = [
    computeBudgetInstruction(2, 400_000n),
    computeBudgetInstruction(3, 25_399n),
    {
      programAddress: program,
      accounts: [
        { address: wallet, role: AccountRole.WRITABLE_SIGNER },
        { address: usdc, role: AccountRole.WRITABLE },
        { address: vault, role: AccountRole.READONLY },
      ],
      data: Uint8Array.of(1, 2, 3),
    },
    {
      programAddress: MEMO,
      accounts: [
        { address: usdc, role: AccountRole.WRITABLE },
        { address: token, role: AccountRole.WRITABLE },
      ],
      data: Uint8Array.of(9),
    },
  ];
  const wire = (instructions: Instruction[], options: { tables?: boolean; blockhash?: string } = {}) =>
    pipe(
      createTransactionMessage({ version: 0 }),
      (m) => setTransactionMessageFeePayer(wallet, m),
      (m) =>
        setTransactionMessageLifetimeUsingBlockhash(
          {
            blockhash: (options.blockhash ?? "4uQeVj5tqViQh7yWWGStvkEG1Zmhx6uasJtWCJziofM") as Blockhash,
            lastValidBlockHeight: 100n,
          },
          m,
        ),
      (m) => appendTransactionMessageInstructions(instructions, m),
      (m) =>
        options.tables
          ? compressTransactionMessageUsingAddressLookupTables(m, { [table]: [vault, token] })
          : m,
      (m) => new Uint8Array(getTransactionEncoder().encode(compileTransaction(m))),
    );
  const raised = [computeBudgetInstruction(2, 460_000n), computeBudgetInstruction(3, 100_000n)];
  const [, , sell, swap] = issuedInstructions;
  return {
    wallet,
    stranger,
    usdc,
    issuedInstructions,
    wire,
    sell,
    swap,
    raised,
    guards: guards(wallet, usdc, token),
  };
}

it("accepts the issued sale with a raised budget and the wallet's three assertions appended", async () => {
  const s = await sale();
  const issued = s.wire(s.issuedInstructions);
  const signed = s.wire([...s.raised, s.sell, s.swap, ...s.guards]);
  // 460,000 units at 100,000 micro-lamports is 46,000 lamports; the issued 400,000 at 25,399 is 10,160.
  expect(walletAdditions(issued, signed)).toEqual({ extraFeeLamports: 46_000 - 10_160 });
});

it("accepts the additions when the sale loads accounts from a lookup table", async () => {
  const s = await sale();
  const issued = s.wire(s.issuedInstructions, { tables: true });
  const signed = s.wire([...s.issuedInstructions, ...s.guards.slice(0, 2)], { tables: true });
  expect(walletAdditions(issued, signed)).toEqual({ extraFeeLamports: 0 });
});

it("accepts a unit limit the wallet tightened to what it simulated", async () => {
  const s = await sale();
  const signed = s.wire([
    computeBudgetInstruction(2, 180_000n),
    ...s.issuedInstructions.slice(1),
    ...s.guards,
  ]);
  expect(walletAdditions(s.wire(s.issuedInstructions), signed)).toEqual({ extraFeeLamports: 0 });
});

it.each<[string, (s: Awaited<ReturnType<typeof sale>>) => Instruction[]]>([
  [
    "an instruction to another program appended",
    (s) => [...s.issuedInstructions, { programAddress: MEMO, data: Uint8Array.of(1) }],
  ],
  [
    "an instruction to another program between the issued ones and the assertions",
    (s) => [...s.issuedInstructions, { programAddress: SYSTEM, data: Uint8Array.of(2) }, ...s.guards],
  ],
  [
    "a changed issued instruction",
    (s) => [...s.raised, { ...s.sell, data: Uint8Array.of(1, 2, 4) }, s.swap, ...s.guards],
  ],
  [
    "an issued instruction given another account",
    (s) => [
      ...s.raised,
      {
        ...s.sell,
        accounts: [...(s.sell.accounts ?? []), { address: s.stranger, role: AccountRole.READONLY }],
      },
      s.swap,
    ],
  ],
  ["reordered issued instructions", (s) => [...s.raised, s.swap, s.sell, ...s.guards]],
  ["a missing issued instruction", (s) => [...s.raised, s.sell, ...s.guards]],
  ["an assertion in front of the issued instructions", (s) => [s.guards[0], ...s.issuedInstructions]],
  [
    "an added signer",
    (s) => [
      ...s.issuedInstructions,
      { ...s.guards[0], accounts: [{ address: s.stranger, role: AccountRole.READONLY_SIGNER }] },
    ],
  ],
  [
    "an added writable account",
    (s) => [
      ...s.issuedInstructions,
      { ...s.guards[0], accounts: [{ address: s.stranger, role: AccountRole.WRITABLE }] },
    ],
  ],
  [
    "the guard program's memory write",
    (s) => [...s.issuedInstructions, { ...s.guards[0], data: Uint8Array.of(0, 0, 0) }],
  ],
  ["a guard instruction with no data", (s) => [...s.issuedInstructions, { ...s.guards[0], data: undefined }]],
  [
    "a compute unit limit above the chain's most",
    (s) => [computeBudgetInstruction(2, 1_400_001n), computeBudgetInstruction(3, 1n), s.sell, s.swap],
  ],
  [
    "a priority fee above the most Kasor issues",
    (s) => [s.raised[0], computeBudgetInstruction(3, 2_200_000n), s.sell, s.swap],
  ],
  [
    "a compute budget instruction of another kind in the unit price's place",
    (s) => [s.raised[0], { ...s.raised[1], data: Uint8Array.of(1, 0, 0, 4, 0) }, s.sell, s.swap],
  ],
])("refuses %s", async (_, change) => {
  const s = await sale();
  expect(walletAdditions(s.wire(s.issuedInstructions), s.wire(change(s)))).toHaveProperty("refused");
});

it("refuses another blockhash, other lookup tables and a transaction of another wallet", async () => {
  const s = await sale();
  const other = await sale();
  const issued = s.wire(s.issuedInstructions);
  const guarded = [...s.issuedInstructions, ...s.guards];
  expect(
    walletAdditions(issued, s.wire(guarded, { blockhash: "11111111111111111111111111111111" })),
  ).toHaveProperty("refused");
  expect(walletAdditions(issued, s.wire(guarded, { tables: true }))).toHaveProperty("refused");
  expect(walletAdditions(issued, other.wire(other.issuedInstructions))).toHaveProperty("refused");
  expect(walletAdditions(issued, new Uint8Array(3))).toHaveProperty("refused");
});
