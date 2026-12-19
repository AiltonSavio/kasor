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
  expect(walletAdditions(issued, signed, "mainnet")).toEqual({ extraFeeLamports: 46_000 - 10_160 });
});

it("accepts the additions when the sale loads accounts from a lookup table", async () => {
  const s = await sale();
  const issued = s.wire(s.issuedInstructions, { tables: true });
  const signed = s.wire([...s.issuedInstructions, ...s.guards.slice(0, 2)], { tables: true });
  expect(walletAdditions(issued, signed, "mainnet")).toEqual({ extraFeeLamports: 0 });
});

it("accepts a unit limit the wallet tightened to what it simulated", async () => {
  const s = await sale();
  const signed = s.wire([
    computeBudgetInstruction(2, 180_000n),
    ...s.issuedInstructions.slice(1),
    ...s.guards,
  ]);
  expect(walletAdditions(s.wire(s.issuedInstructions), signed, "mainnet")).toEqual({ extraFeeLamports: 0 });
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
  expect(walletAdditions(s.wire(s.issuedInstructions), s.wire(change(s)), "mainnet")).toHaveProperty(
    "refused",
  );
});

it("refuses another blockhash, other lookup tables and a transaction of another wallet", async () => {
  const s = await sale();
  const other = await sale();
  const issued = s.wire(s.issuedInstructions);
  const guarded = [...s.issuedInstructions, ...s.guards];
  expect(
    walletAdditions(issued, s.wire(guarded, { blockhash: "11111111111111111111111111111111" }), "mainnet"),
  ).toHaveProperty("refused");
  expect(walletAdditions(issued, s.wire(guarded, { tables: true }), "mainnet")).toHaveProperty("refused");
  expect(walletAdditions(issued, other.wire(other.issuedInstructions), "mainnet")).toHaveProperty("refused");
  expect(walletAdditions(issued, new Uint8Array(3), "mainnet")).toHaveProperty("refused");
});

it("accepts compute budget settings the wallet put in front, reordered or added", async () => {
  const s = await sale();
  const [limit, price] = s.issuedInstructions;
  const issued = s.wire([limit, s.sell, s.swap]);
  // 400,000 units at 100,000 micro-lamports is 40,000 lamports more than the issued limit with no price.
  const loadedSize = { ...limit, data: Uint8Array.of(4, 0, 0, 4, 0) };
  for (const signed of [
    [price, limit, s.sell, s.swap, ...s.guards],
    [{ ...price, data: s.raised[1].data }, limit, loadedSize, s.sell, s.swap, ...s.guards],
  ])
    expect(walletAdditions(issued, s.wire(signed), "mainnet")).toHaveProperty("extraFeeLamports");
  expect(walletAdditions(issued, s.wire([s.raised[1], limit, s.sell, s.swap]), "mainnet")).toEqual({
    extraFeeLamports: 40_000,
  });
  expect(
    walletAdditions(s.wire(s.issuedInstructions), s.wire([s.sell, ...s.raised, s.swap]), "mainnet"),
  ).toHaveProperty("extraFeeLamports");
});

it("accepts a wallet that dropped every compute budget setting, and the program's key with them", async () => {
  const s = await sale();
  const bare = s.wire([s.sell, s.swap, ...s.guards]);
  expect(walletAdditions(s.wire(s.issuedInstructions), bare, "mainnet")).toEqual({ extraFeeLamports: 0 });
});

it("caps the wallet's priority fee at the most Kasor's own issue could pay", async () => {
  const s = await sale();
  const price = computeBudgetInstruction(3, 2_000_000n);
  // Issued with no limit, three instructions may take 600,000 units: 1,200,000 lamports at 2,000,000 micro-lamports.
  const issued = s.wire([price, s.sell, s.swap]);
  const signed = s.wire([computeBudgetInstruction(2, 550_000n), price, s.sell, s.swap, ...s.guards]);
  expect(walletAdditions(issued, signed, "mainnet")).toEqual({ extraFeeLamports: 1_100_000 });
});

it("refuses a compute budget setting given twice", async () => {
  const s = await sale();
  const twice = s.wire([...s.raised, s.sell, computeBudgetInstruction(2, 500_000n), s.swap]);
  expect(walletAdditions(s.wire(s.issuedInstructions), twice, "mainnet")).toEqual({
    refused: "a compute budget setting is given twice",
    fromIssue: true,
  });
});

it("counts the priority fee of a message that sets no unit limit by its bounds", async () => {
  const s = await sale();
  const [limit, price] = s.issuedInstructions;
  // Issued with a price and no limit: the chain may give it as little as nothing, so all of the wallet's 46,000 is extra.
  const unlimited = s.wire([s.raised[1], s.sell, s.swap]);
  expect(walletAdditions(unlimited, s.wire([...s.raised, s.sell, s.swap, ...s.guards]), "mainnet")).toEqual({
    extraFeeLamports: 46_000,
  });
  // Signed with no limit: six instructions may take 1,200,000 units, 30,479 lamports at 25,399, against the issued 10,160.
  expect(
    walletAdditions(
      s.wire([limit, price, s.sell, s.swap]),
      s.wire([price, s.sell, s.swap, ...s.guards]),
      "mainnet",
    ),
  ).toEqual({ extraFeeLamports: 20_319 });
});

it("trusts the guard program on mainnet only, where it cannot be upgraded", async () => {
  const s = await sale();
  const issued = s.wire(s.issuedInstructions);
  expect(walletAdditions(issued, s.wire([...s.issuedInstructions, ...s.guards]), "devnet")).toMatchObject({
    refused: "an added instruction is not a wallet guard's",
  });
  expect(walletAdditions(issued, s.wire([...s.raised, s.sell, s.swap]), "devnet")).toEqual({
    extraFeeLamports: 46_000 - 10_160,
  });
});

it("says whether a refused transaction is this issue changed by the wallet or another transaction", async () => {
  const s = await sale();
  const other = await sale();
  const issued = s.wire(s.issuedInstructions);
  const verdict = (instructions: Instruction[], options?: { blockhash?: string }) =>
    walletAdditions(issued, s.wire(instructions, options), "mainnet");
  const changed = [
    [...s.issuedInstructions, { programAddress: MEMO, data: Uint8Array.of(1) }],
    [s.raised[0], computeBudgetInstruction(3, 2_200_000n), s.sell, s.swap],
    [
      ...s.issuedInstructions,
      { ...s.guards[0], accounts: [{ address: s.stranger, role: AccountRole.WRITABLE }] },
    ],
    [s.guards[0], ...s.issuedInstructions],
  ];
  for (const instructions of changed)
    expect(verdict(instructions)).toMatchObject({ refused: expect.any(String), fromIssue: true });
  const others = [
    verdict(s.issuedInstructions, { blockhash: "11111111111111111111111111111111" }),
    verdict([...s.raised, { ...s.sell, data: Uint8Array.of(1, 2, 4) }, s.swap]),
    verdict([...s.raised, s.swap, s.sell]),
    walletAdditions(issued, other.wire(other.issuedInstructions), "mainnet"),
    walletAdditions(issued, new Uint8Array(3), "mainnet"),
  ];
  for (const answer of others)
    expect(answer).toMatchObject({ refused: expect.any(String), fromIssue: false });
});
