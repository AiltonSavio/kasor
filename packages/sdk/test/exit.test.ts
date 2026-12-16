import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import {
  AccountRole,
  type Address,
  address,
  createNoopSigner,
  generateKeyPairSigner,
  getAddressEncoder,
  getCompiledTransactionMessageDecoder,
  type Instruction,
  type KeyPairSigner,
  type Transaction,
} from "@solana/kit";
import {
  COMPUTE_BUDGET_PROGRAM_ADDRESS,
  getSetComputeUnitLimitInstruction,
} from "@solana-program/compute-budget";
import {
  ASSOCIATED_TOKEN_PROGRAM_ADDRESS,
  findAssociatedTokenPda,
  TOKEN_PROGRAM_ADDRESS,
} from "@solana-program/token";
import { beforeAll, describe, expect, it, vi } from "vitest";
import {
  AUTH_RULES_PROGRAM_ADDRESS,
  buildExit,
  type CardStandard,
  type CollectorCryptSettleQuote,
  type Exit,
  type ExitChain,
  type ExitResult,
  FORFEIT_DISCRIMINATOR,
  FORFEIT_LEGACY_DISCRIMINATOR,
  FORFEIT_PNFT_DISCRIMINATOR,
  FOUNDATION_RULE_SET_ADDRESS,
  findClaimTokenAddress,
  findConfigPda,
  findKasorPda,
  findPnftMetadataAddress,
  getConfigEncoder,
  getLoanEncoder,
  getLookupTableAddresses,
  getPnftLookupTableAddresses,
  getReclaimUndrawnInstruction,
  getReclaimWithDebtInstruction,
  KASOR_PROGRAM_ADDRESS,
  LoanState,
  type LookupTables,
  MEMO_MAX_LEN,
  MPL_CORE_PROGRAM_ADDRESS,
  PACKET_LIMIT,
  RECLAIM_DISCRIMINATOR,
  RECLAIM_LEGACY_DISCRIMINATOR,
  RECLAIM_PNFT_DISCRIMINATOR,
  type RuleSetSimulation,
  SETTLE_DISCRIMINATOR,
  SETTLE_LEGACY_DISCRIMINATOR,
  SETTLE_PNFT_DISCRIMINATOR,
  signExit,
  TOKEN_METADATA_PROGRAM_ADDRESS,
  transactionInstructions,
  transactionSize,
} from "../src";

const fixture = (path: string) =>
  JSON.parse(
    readFileSync(
      fileURLToPath(new URL(`../../../programs/kasor/tests/fixtures/${path}`, import.meta.url)),
      "utf8",
    ),
  );
const PNFT_METADATA = new Uint8Array(Buffer.from(fixture("pnft/pnft_metadata.devnet.json").data, "base64"));
const LEGACY_METADATA = new Uint8Array(
  Buffer.from(fixture("legacy/legacy_metadata.mainnet.json").data, "base64"),
);

const SYSTEM = address("11111111111111111111111111111111");
const USDC_MINT = address("Gh9ZwEmdLJ8DscKNTkTqPbNwLNNBjuSzaG9Vp2KGtKJr");
const CC_PROGRAM = address("CcBuyM7sDhedBGLZxivBvgZVdqzrQAG66KYHgnTTEpLF");
const POLICY = address("6UjEiB4XzrFmxxfzchy95Vygaeo11uvstBYJTqDTbHjq");
const COLLECTION = address("CCryptUfeFSZ3Fgc9FLeKrhLVAP67FSqi1GuVoj9CRac");
const TREASURY = address("Lowovruwau5pKnA7yhGj3JiE5moXTsn7mGG6dU53S2z");
const LANE_TREASURY = address("9ZSgA3PMjeAU8K6CWzgJ8oDnhZwwSgHZu6KP3X95t7Jq");
const RENT_VAULT = address("HypwMQDGznHy2h3mTwkTAViCnT11TxAFti1dpWeV4Vyk");
const RENT_DESTINATION = address("8qbHbw2BbbTHBW1sbeqakYXVKRQM8Ne7pLK7m6CVfeR");
const QUOTE_MARKER = address("2MLihw14FcQM6araywX75XwmRsnPLwQvqHuEjWhU8zD5");
const CARD = address("4jSyN6uPxkWwEe42to8uinQ5Pj6R8ME2hyw4yq8rKM7h");
const CORE_TABLE = address("Ck24TLt6CTpYRxnw9E1kzDibNXJuhyoJR6gPiKscs4Rs");
const PNFT_TABLE = address("jg9YrwYVak6zGAuNiM5cvZnhgFe4jDpGFUXR3UDa2Mi");
const THEIR_TABLE = address("AFyZSaCYLgWuLhkbjM7LwxmxGbFsd4Ybqe8SpCPm8su6");
const SWAP_PROGRAM = address("JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4");
const SWAP_POOL = address("58oQChx4yWmvKdwLLZzBi4ChoCc2fqCUWBkwMihLYQo2");
const ED25519 = address("Ed25519SigVerify111111111111111111111111111");
const BLOCKHASH = "EETubP5AKHgjPAhzPAFcb8BAY1hMH639CWCFTqi3hq1k";
const LOAN_NUMBER = 7n;

const encode = (a: Address) => getAddressEncoder().encode(a);

function quote(memoBytes = 20): CollectorCryptSettleQuote {
  return {
    price: "28050000",
    expiresAt: 1_800_000_000,
    quoteId: "4242",
    destinationOwner: TREASURY,
    memo: "m".repeat(memoBytes),
    ed25519Instruction: { programId: ED25519, data: Buffer.from(new Uint8Array(144)).toString("base64") },
    treasury: LANE_TREASURY,
    quoteMarker: QUOTE_MARKER,
    rentVault: RENT_VAULT,
  };
}

function coreAsset(collection: Address = COLLECTION): Uint8Array {
  const data = new Uint8Array(120);
  data[0] = 1;
  data.set(encode(CARD), 1);
  data[33] = 2;
  data.set(encode(collection), 34);
  return data;
}

function policyData(): Uint8Array {
  const data = new Uint8Array(1_932);
  data.set(encode(RENT_DESTINATION), 1_676);
  return data;
}

function unknownShape(): Uint8Array {
  const data = new Uint8Array(PNFT_METADATA);
  const view = new DataView(data.buffer);
  let at = 65;
  for (let i = 0; i < 3; i++) at += 4 + view.getUint32(at, true);
  at += 2;
  at += data[at] === 1 ? 1 + 4 + view.getUint32(at + 1, true) * 34 : 1;
  at += 2;
  at += data[at] === 1 ? 2 : 1;
  data[at + 1] = 9;
  return data;
}

function namingNoRuleSet(): Uint8Array {
  const data = new Uint8Array(PNFT_METADATA);
  const at = Buffer.from(data).indexOf(Buffer.from(encode(FOUNDATION_RULE_SET_ADDRESS)));
  data[at - 1] = 0;
  return data;
}

const STANDARD_NUMBER: Record<CardStandard, number> = { core: 0, pnft: 1, legacy: 2, compressed: 3 };

type Account = { owner: Address; data: Uint8Array };

type WorldOptions = {
  standard?: CardStandard;
  state?: "drawn" | "deposited";
  loanStandard?: number;
  treasury?: Address;
  metadata?: Uint8Array;
  tables?: "loaded" | "none" | "throws" | "unrelated";
  simulate?: (ruleSet: "foundation" | "none", n: number) => RuleSetSimulation;
};

let player: KeyPairSigner;
let bot: KeyPairSigner;
let coreTable: LookupTables;
let pnftTable: LookupTables;

beforeAll(async () => {
  player = await generateKeyPairSigner();
  bot = await generateKeyPairSigner();
  coreTable = {
    [CORE_TABLE]: await getLookupTableAddresses({
      usdcMint: USDC_MINT,
      ccPolicy: POLICY,
      laneTreasury: LANE_TREASURY,
      rentVault: RENT_VAULT,
      collection: COLLECTION,
    }),
  };
  pnftTable = {
    [PNFT_TABLE]: await getPnftLookupTableAddresses({
      collectorCryptEntries: [
        TOKEN_METADATA_PROGRAM_ADDRESS,
        AUTH_RULES_PROGRAM_ADDRESS,
        FOUNDATION_RULE_SET_ADDRESS,
        TOKEN_PROGRAM_ADDRESS,
        ASSOCIATED_TOKEN_PROGRAM_ADDRESS,
        SYSTEM,
        address("Sysvar1nstructions1111111111111111111111111"),
        CC_PROGRAM,
        POLICY,
        USDC_MINT,
        LANE_TREASURY,
        ED25519,
        COMPUTE_BUDGET_PROGRAM_ADDRESS,
      ],
      usdcMint: USDC_MINT,
      rentVault: RENT_VAULT,
    }),
  };
});

async function world(options: WorldOptions = {}) {
  const standard = options.standard ?? "core";
  const accounts = new Map<Address, Account>();
  const [loanAddress] = await findKasorPda("loan", CARD);
  const [configAddress] = await findConfigPda();
  const metadataAddress = await findPnftMetadataAddress(CARD);
  const drawn = (options.state ?? "drawn") === "drawn";
  accounts.set(loanAddress, {
    owner: KASOR_PROGRAM_ADDRESS,
    data: new Uint8Array(
      getLoanEncoder().encode({
        version: 3,
        bump: 255,
        custodyBump: 255,
        state: drawn ? LoanState.Drawn : LoanState.Deposited,
        standard: options.loanStandard ?? STANDARD_NUMBER[standard],
        loanNumber: LOAN_NUMBER,
        pool: SYSTEM,
        player: player.address,
        card: CARD,
        principal: drawn ? 20_000_000n : 0n,
        fee: drawn ? 200_000n : 0n,
        floor: 0n,
        windowEnd: 0n,
        deadline: 0n,
        depositedAt: 0n,
        drawnAt: 0n,
        recoveryAt: 0n,
      }),
    ),
  });
  accounts.set(configAddress, {
    owner: KASOR_PROGRAM_ADDRESS,
    data: new Uint8Array(
      getConfigEncoder().encode({
        version: 2,
        bump: 255,
        poolBump: 255,
        paused: false,
        admin: bot.address,
        attestor: bot.address,
        usdcMint: USDC_MINT,
        ccProgram: CC_PROGRAM,
        ccPolicy: POLICY,
        limits: {
          maxDrawBps: 7_500,
          feeBps: 100,
          minDraw: 10_000_000n,
          maxLoan: 200_000_000n,
          maxOutstanding: 1_000_000_000n,
          windowBufferSecs: 14_400n,
          minTimeLeftSecs: 7_200n,
          maxWindowSecs: 2_678_400n,
          longestLoanSecs: 900n,
        },
        outstandingPrincipal: 0n,
        funded: 100_000_000n,
        nextLoanNumber: 8n,
        treasury: options.treasury ?? TREASURY,
        forfeitedUnpaid: 0n,
      }),
    ),
  });
  if (standard === "core") accounts.set(CARD, { owner: MPL_CORE_PROGRAM_ADDRESS, data: coreAsset() });
  else
    accounts.set(metadataAddress, {
      owner: TOKEN_METADATA_PROGRAM_ADDRESS,
      data: options.metadata ?? (standard === "pnft" ? PNFT_METADATA : LEGACY_METADATA),
    });
  accounts.set(POLICY, { owner: CC_PROGRAM, data: policyData() });

  const read: Address[] = [];
  const simulated: Transaction[] = [];
  const tablesAsked: CardStandard[] = [];
  let failWith: Error | undefined;
  let failing: string | undefined;
  const fails = (what: string) => failWith !== undefined && (failing === undefined || failing === what);
  const ours = (asked: CardStandard) => (asked === "core" ? coreTable : pnftTable);
  const chain: ExitChain = {
    async getAccount(a) {
      if (failWith && fails(a)) throw failWith;
      read.push(a);
      return accounts.get(a) ?? null;
    },
    async getLatestBlockhash() {
      if (failWith && fails("blockhash")) throw failWith;
      return { blockhash: BLOCKHASH as never, lastValidBlockHeight: 1_234n };
    },
    async simulateTransaction(transaction) {
      simulated.push(transaction);
      const used = instructionsOf(transaction).some((ix) =>
        (ix.accounts ?? []).some((meta) => meta.address === FOUNDATION_RULE_SET_ADDRESS),
      );
      return (options.simulate ?? (() => ({ ok: true })))(used ? "foundation" : "none", simulated.length);
    },
    async lookupTableFor(asked) {
      tablesAsked.push(asked);
      const mode = options.tables ?? "loaded";
      if (mode === "throws") throw new Error("the table could not be read");
      if (mode === "none") return null;
      if (mode === "unrelated") return { [PNFT_TABLE]: [QUOTE_MARKER, RENT_DESTINATION] };
      return ours(asked);
    },
  };
  const instructionsOf = (transaction: Transaction): Instruction[] =>
    transactionInstructions(transaction, { ...coreTable, ...pnftTable, ...THEIR_TABLES });
  return {
    chain,
    accounts,
    read,
    simulated,
    tablesAsked,
    loanAddress,
    configAddress,
    metadataAddress,
    instructionsOf,
    failWith(error: Error, only?: string) {
      failWith = error;
      failing = only;
    },
  };
}

const THEIR_TABLES: LookupTables = { [THEIR_TABLE]: [SWAP_PROGRAM, SWAP_POOL] };

const ask = (kind: "reclaim" | "forfeit", by: Address, extra: Partial<Exit> = {}): Exit =>
  ({ kind, card: CARD, loanNumber: LOAN_NUMBER, by, ...extra }) as Exit;
const askSettle = (by: Address, memoBytes?: number): Exit => ({
  kind: "settle",
  quote: quote(memoBytes),
  card: CARD,
  loanNumber: LOAN_NUMBER,
  by,
});

function built(result: ExitResult) {
  if (!result.ok) throw new Error(`expected a built Exit, got ${result.reason}: ${result.detail}`);
  return result;
}

function refused(result: ExitResult) {
  if (result.ok) throw new Error("expected a reason, got a built Exit");
  return result;
}

const startsWith = (data: Uint8Array | undefined, prefix: ArrayLike<number>) =>
  data !== undefined && Array.from(prefix).every((b, i) => data[i] === b);
const isBudget = (ix: Instruction) => ix.programAddress === COMPUTE_BUDGET_PROGRAM_ADDRESS;
const limitOf = (ix: Instruction | undefined): number | undefined =>
  ix && isBudget(ix) && ix.data?.[0] === 2
    ? new DataView(ix.data.buffer, ix.data.byteOffset + 1, 4).getUint32(0, true)
    : undefined;
const priceOf = (ix: Instruction | undefined): bigint | undefined =>
  ix && isBudget(ix) && ix.data?.[0] === 3
    ? new DataView(ix.data.buffer, ix.data.byteOffset + 1, 8).getBigUint64(0, true)
    : undefined;
const shape = (ix: Instruction) => ({
  program: ix.programAddress,
  data: Array.from(ix.data ?? []),
  accounts: (ix.accounts ?? []).map((meta) => meta.address),
});
const touches = (ix: Instruction | undefined, a: Address) =>
  (ix?.accounts ?? []).some((meta) => meta.address === a);
const lookupsOf = (transaction: Transaction) =>
  (
    getCompiledTransactionMessageDecoder().decode(transaction.messageBytes) as {
      addressTableLookups?: { lookupTableAddress: Address }[];
    }
  ).addressTableLookups?.map((l) => l.lookupTableAddress) ?? [];
const feePayerOf = (transaction: Transaction) =>
  getCompiledTransactionMessageDecoder().decode(transaction.messageBytes).staticAccounts[0];
const swapInstruction = (bytes = 8): Instruction => ({
  programAddress: SWAP_PROGRAM,
  accounts: [{ address: SWAP_POOL, role: 1 }],
  data: new Uint8Array(bytes).fill(7),
});

describe("the six callers", () => {
  it("a Player repays a Core Loan: the one Reclaim, no compute limit, through our table", async () => {
    const w = await world();
    const exit = built(await buildExit(w.chain, ask("reclaim", player.address)));
    const instructions = w.instructionsOf(exit.transaction);
    const expected = await getReclaimWithDebtInstruction({
      player: createNoopSigner(player.address),
      card: CARD,
      collection: COLLECTION,
      usdcMint: USDC_MINT,
      expectedLoanNumber: LOAN_NUMBER,
    });
    expect(instructions.map(shape)).toEqual([shape(expected)]);
    expect(feePayerOf(exit.transaction)).toBe(player.address);
    expect(exit.lastValidBlockHeight).toBe(1_234n);
    expect(exit.notes).toEqual({
      standard: "core",
      ruleSet: { kind: "none" },
      lookupTable: { state: "used" },
      repays: true,
    });
    expect(lookupsOf(exit.transaction)).toEqual([CORE_TABLE]);
    expect(w.tablesAsked).toEqual(["core"]);
  });

  it("a Player takes back a Card never drawn against: the undrawn Reclaim, and the Config is not read", async () => {
    const w = await world({ state: "deposited" });
    w.accounts.delete(w.configAddress);
    const exit = built(await buildExit(w.chain, ask("reclaim", player.address)));
    const expected = await getReclaimUndrawnInstruction({
      player: createNoopSigner(player.address),
      card: CARD,
      collection: COLLECTION,
      expectedLoanNumber: LOAN_NUMBER,
    });
    expect(w.instructionsOf(exit.transaction).map(shape)).toEqual([shape(expected)]);
    expect(w.read).not.toContain(w.configAddress);
    expect(exit.notes.repays).toBe(false);
  });

  it("a Player settles a Legacy NFT Loan: her USDC account is created first and receives her share", async () => {
    const w = await world({ standard: "legacy" });
    const exit = built(await buildExit(w.chain, askSettle(player.address)));
    const instructions = w.instructionsOf(exit.transaction);
    const [playerUsdc] = await findAssociatedTokenPda({
      owner: player.address,
      tokenProgram: TOKEN_PROGRAM_ADDRESS,
      mint: USDC_MINT,
    });
    expect(instructions).toHaveLength(4);
    expect(instructions[0]?.programAddress).toBe(ASSOCIATED_TOKEN_PROGRAM_ADDRESS);
    expect(touches(instructions[0], playerUsdc)).toBe(true);
    expect(limitOf(instructions[1])).toBe(450_000);
    expect(instructions[2]?.programAddress).toBe(ED25519);
    expect(startsWith(instructions[3]?.data as Uint8Array, SETTLE_LEGACY_DISCRIMINATOR)).toBe(true);
    expect(touches(instructions[3], playerUsdc)).toBe(true);
    expect(touches(instructions[3], RENT_DESTINATION)).toBe(true);
    expect(exit.notes.standard).toBe("legacy");
    expect(w.tablesAsked).toEqual(["legacy"]);
  });

  it("a Player repays a pNFT Loan after a swap: one limit, one price, their tables with ours", async () => {
    const w = await world({ standard: "pnft" });
    const exit = built(
      await buildExit(
        w.chain,
        ask("reclaim", player.address, {
          first: {
            instructions: [swapInstruction()],
            computeUnits: 150_000,
            unitPrice: 1_100n,
            lookupTables: THEIR_TABLES,
          },
        }),
      ),
    );
    const instructions = w.instructionsOf(exit.transaction);
    expect(instructions).toHaveLength(4);
    expect(limitOf(instructions[0])).toBe(550_000);
    expect(priceOf(instructions[1])).toBe(300n);
    expect(shape(instructions[2] as Instruction)).toEqual(shape(swapInstruction()));
    expect(startsWith(instructions[3]?.data as Uint8Array, RECLAIM_PNFT_DISCRIMINATOR)).toBe(true);
    expect(instructions.filter(isBudget)).toHaveLength(2);
    expect(lookupsOf(exit.transaction).sort()).toEqual([THEIR_TABLE, PNFT_TABLE].sort());
    expect(exit.notes.ruleSet).toEqual({ kind: "named", ruleSet: FOUNDATION_RULE_SET_ADDRESS });
  });

  it("a Player takes a prediction win and repays a Core Loan: an allowance for each part under one limit", async () => {
    const w = await world();
    const claim = swapInstruction(12);
    const exit = built(
      await buildExit(w.chain, ask("reclaim", player.address, { first: { instructions: [claim] } })),
    );
    const instructions = w.instructionsOf(exit.transaction);
    expect(instructions).toHaveLength(3);
    expect(limitOf(instructions[0])).toBe(350_000);
    expect(shape(instructions[1] as Instruction)).toEqual(shape(claim));
    expect(startsWith(instructions[2]?.data as Uint8Array, RECLAIM_DISCRIMINATOR)).toBe(true);
  });

  it("the Settle Bot settles a pNFT Loan: no USDC account is created and the share goes to the Claim account", async () => {
    const w = await world({ standard: "pnft" });
    const exit = built(await buildExit(w.chain, askSettle(bot.address)));
    const instructions = w.instructionsOf(exit.transaction);
    expect(instructions).toHaveLength(3);
    expect(limitOf(instructions[0])).toBe(600_000);
    expect(instructions[1]?.programAddress).toBe(ED25519);
    expect(startsWith(instructions[2]?.data as Uint8Array, SETTLE_PNFT_DISCRIMINATOR)).toBe(true);
    expect(touches(instructions[2], await findClaimTokenAddress(player.address, USDC_MINT))).toBe(true);
    expect(touches(instructions[2], RENT_DESTINATION)).toBe(true);
    expect(touches(instructions[2], FOUNDATION_RULE_SET_ADDRESS)).toBe(true);
    expect(feePayerOf(exit.transaction)).toBe(bot.address);
    expect(w.simulated).toEqual([]);
    expect(transactionSize(exit.transaction)).toBeLessThanOrEqual(PACKET_LIMIT);
  });

  it("the Settle Bot forfeits a Core Loan to the Config's Treasury", async () => {
    const w = await world();
    const exit = built(await buildExit(w.chain, ask("forfeit", bot.address)));
    const instructions = w.instructionsOf(exit.transaction);
    expect(instructions).toHaveLength(2);
    expect(limitOf(instructions[0])).toBe(200_000);
    expect(startsWith(instructions[1]?.data as Uint8Array, FORFEIT_DISCRIMINATOR)).toBe(true);
    expect(touches(instructions[1], TREASURY)).toBe(true);
    expect(touches(instructions[1], COLLECTION)).toBe(true);
  });
});

describe("every pair of Card standard and Exit", () => {
  const pairs: [CardStandard, Exit["kind"], ArrayLike<number>, number | undefined][] = [
    ["core", "reclaim", RECLAIM_DISCRIMINATOR, undefined],
    ["core", "settle", SETTLE_DISCRIMINATOR, 400_000],
    ["core", "forfeit", FORFEIT_DISCRIMINATOR, 200_000],
    ["pnft", "reclaim", RECLAIM_PNFT_DISCRIMINATOR, 400_000],
    ["pnft", "settle", SETTLE_PNFT_DISCRIMINATOR, 600_000],
    ["pnft", "forfeit", FORFEIT_PNFT_DISCRIMINATOR, 400_000],
    ["legacy", "reclaim", RECLAIM_LEGACY_DISCRIMINATOR, 300_000],
    ["legacy", "settle", SETTLE_LEGACY_DISCRIMINATOR, 450_000],
    ["legacy", "forfeit", FORFEIT_LEGACY_DISCRIMINATOR, 300_000],
  ];
  for (const [standard, kind, discriminator, limit] of pairs) {
    it(`${standard} ${kind}: its instruction, with the compute limit it sets alone`, async () => {
      const w = await world({ standard });
      const by = kind === "reclaim" ? player.address : bot.address;
      const exit = built(await buildExit(w.chain, kind === "settle" ? askSettle(by) : ask(kind, by)));
      const instructions = w.instructionsOf(exit.transaction);
      expect(startsWith(instructions.at(-1)?.data as Uint8Array, discriminator)).toBe(true);
      expect(instructions.at(-1)?.programAddress).toBe(KASOR_PROGRAM_ADDRESS);
      expect(instructions.filter(isBudget).map(limitOf)).toEqual(limit === undefined ? [] : [limit]);
      expect(exit.notes.standard).toBe(standard);
      expect(transactionSize(exit.transaction)).toBeLessThanOrEqual(PACKET_LIMIT);
    });
  }

  it("an undrawn Reclaim passes no USDC account and no Config, whatever the standard", async () => {
    for (const standard of ["core", "pnft", "legacy"] as const) {
      const w = await world({ standard, state: "deposited" });
      const exit = built(await buildExit(w.chain, ask("reclaim", player.address)));
      const reclaim = w.instructionsOf(exit.transaction).at(-1);
      expect(touches(reclaim, USDC_MINT)).toBe(false);
      expect(touches(reclaim, w.configAddress)).toBe(false);
      const ownProgram = (reclaim?.accounts ?? []).filter((meta) => meta.address === KASOR_PROGRAM_ADDRESS);
      expect(ownProgram.length).toBeGreaterThan(0);
      for (const slot of ownProgram) expect(slot.role).toBe(AccountRole.READONLY);
      expect(w.read).not.toContain(w.configAddress);
    }
  });

  it("the Player signs a pNFT Reclaim twice over: as the Player and as the Payer", async () => {
    const w = await world({ standard: "pnft", tables: "none" });
    const exit = built(await buildExit(w.chain, ask("reclaim", player.address)));
    const signers = (w.instructionsOf(exit.transaction).at(-1)?.accounts ?? []).filter(
      (meta) => meta.role === AccountRole.WRITABLE_SIGNER || meta.role === AccountRole.READONLY_SIGNER,
    );
    expect(signers.map((meta) => meta.address)).toEqual([player.address, player.address]);
    expect(Object.keys(exit.transaction.signatures)).toEqual([player.address]);
  });
});

describe("the Loan the caller saw", () => {
  it("refuses another Loan number", async () => {
    const w = await world();
    const result = refused(
      await buildExit(w.chain, { ...ask("reclaim", player.address), loanNumber: LOAN_NUMBER + 1n }),
    );
    expect(result.reason).toBe("loan-changed");
    expect(result.detail).toContain("7");
  });

  it("refuses a Loan that is gone, or an account that is not our program's", async () => {
    const w = await world();
    w.accounts.delete(w.loanAddress);
    expect(refused(await buildExit(w.chain, ask("reclaim", player.address))).reason).toBe("loan-changed");
    w.accounts.set(w.loanAddress, { owner: SYSTEM, data: new Uint8Array(200) });
    expect(refused(await buildExit(w.chain, ask("reclaim", player.address))).reason).toBe("loan-changed");
  });

  it("refuses a Settle and a Forfeit of a Loan that is not drawn", async () => {
    const w = await world({ state: "deposited" });
    expect(refused(await buildExit(w.chain, askSettle(bot.address))).reason).toBe("loan-changed");
    expect(refused(await buildExit(w.chain, ask("forfeit", bot.address))).reason).toBe("loan-changed");
  });

  it("refuses a Reclaim by anyone but the Loan's Player", async () => {
    const w = await world();
    expect(refused(await buildExit(w.chain, ask("reclaim", bot.address))).reason).toBe("loan-changed");
  });

  it("names a standard it does not know", async () => {
    const w = await world({ loanStandard: 7 });
    const result = refused(await buildExit(w.chain, ask("reclaim", player.address)));
    expect(result.reason).toBe("unsupported-standard");
    expect(result.standard).toBeUndefined();
  });
});

describe("round trips", () => {
  it("asks for the blockhash beside the Loan, before the Loan is back", async () => {
    const w = await world();
    const asked: string[] = [];
    let answerLoan = () => {};
    const loanBack = new Promise<void>((resolve) => {
      answerLoan = resolve;
    });
    const chain: ExitChain = {
      ...w.chain,
      async getAccount(a) {
        asked.push(a === w.loanAddress ? "loan" : "account");
        if (a === w.loanAddress) await loanBack;
        return w.chain.getAccount(a);
      },
      async getLatestBlockhash() {
        asked.push("blockhash");
        return w.chain.getLatestBlockhash();
      },
    };
    const building = buildExit(chain, ask("reclaim", player.address));
    await vi.waitFor(() => expect(asked).toContain("loan"), { timeout: 10_000 });
    expect([...asked].sort()).toEqual(["blockhash", "loan"]);
    answerLoan();
    built(await building);
    expect(asked.filter((a) => a === "blockhash")).toHaveLength(1);
  });

  it("a refused Loan leaves the blockhash it asked for unused, even one that failed", async () => {
    const w = await world();
    w.accounts.delete(w.loanAddress);
    w.failWith(new Error("blockhash down"), "blockhash");
    expect(refused(await buildExit(w.chain, ask("reclaim", player.address))).reason).toBe("loan-changed");
  });
});

describe("reasons that come back as data", () => {
  it("a Core Card that is missing, or not a Core asset of a collection, is unreadable", async () => {
    const w = await world();
    w.accounts.delete(CARD);
    expect(refused(await buildExit(w.chain, ask("reclaim", player.address))).reason).toBe("card-unreadable");
    w.accounts.set(CARD, { owner: SYSTEM, data: coreAsset() });
    expect(refused(await buildExit(w.chain, ask("reclaim", player.address))).reason).toBe("card-unreadable");
    w.accounts.set(CARD, { owner: MPL_CORE_PROGRAM_ADDRESS, data: new Uint8Array(10) });
    const result = refused(await buildExit(w.chain, ask("reclaim", player.address)));
    expect(result).toMatchObject({ reason: "card-unreadable", standard: "core" });
  });

  it("a pNFT or Legacy NFT without a Metadata of Token Metadata is unreadable", async () => {
    for (const standard of ["pnft", "legacy"] as const) {
      const w = await world({ standard });
      w.accounts.set(w.metadataAddress, { owner: SYSTEM, data: PNFT_METADATA });
      expect(refused(await buildExit(w.chain, ask("forfeit", bot.address))).reason).toBe("card-unreadable");
      w.accounts.delete(w.metadataAddress);
      expect(refused(await buildExit(w.chain, ask("forfeit", bot.address))).reason).toBe("card-unreadable");
    }
  });

  it("a Settle of a pNFT or Legacy NFT needs the policy's Rent destination", async () => {
    for (const standard of ["pnft", "legacy"] as const) {
      const w = await world({ standard });
      w.accounts.delete(POLICY);
      const missing = refused(await buildExit(w.chain, askSettle(bot.address)));
      expect(missing).toMatchObject({
        reason: "policy-unreadable",
        detail: "the policy account could not be read",
      });
      w.accounts.set(POLICY, { owner: SYSTEM, data: policyData() });
      expect(refused(await buildExit(w.chain, askSettle(bot.address))).reason).toBe("policy-unreadable");
      w.accounts.set(POLICY, { owner: CC_PROGRAM, data: new Uint8Array(100) });
      expect(refused(await buildExit(w.chain, askSettle(bot.address)))).toMatchObject({
        reason: "policy-unreadable",
        detail: "not a cc_buyback policy account: wrong length",
      });
    }
  });

  it("a Core Settle reads no policy", async () => {
    const w = await world();
    w.accounts.delete(POLICY);
    built(await buildExit(w.chain, askSettle(bot.address)));
    expect(w.read).not.toContain(POLICY);
  });

  it("a memo over 100 bytes stops a pNFT and a Legacy NFT Settle, not a Core one", async () => {
    for (const standard of ["pnft", "legacy"] as const) {
      const w = await world({ standard });
      built(await buildExit(w.chain, askSettle(bot.address, 100)));
      const result = refused(await buildExit(w.chain, askSettle(bot.address, 101)));
      expect(result).toMatchObject({ reason: "memo-too-long", standard });
      expect(result.detail).toContain("101");
    }
    const core = await world();
    expect((await buildExit(core.chain, askSettle(bot.address, 101))).ok).toBe(true);
  });

  it("a Forfeit needs a Treasury in the Config", async () => {
    for (const standard of ["core", "pnft", "legacy"] as const) {
      const w = await world({ standard, treasury: SYSTEM });
      expect(refused(await buildExit(w.chain, ask("forfeit", bot.address))).reason).toBe("treasury-not-set");
    }
  });

  it("a Config that is missing could not be checked", async () => {
    const w = await world();
    w.accounts.delete(w.configAddress);
    const result = refused(await buildExit(w.chain, ask("reclaim", player.address)));
    expect(result.reason).toBe("could-not-check");
    expect(result.detail).toContain(w.configAddress);
  });

  it("a read that throws comes back with its cause and which read it was, never as a throw", async () => {
    const down = new Error("fetch failed");
    const w = await world({ standard: "legacy" });
    w.failWith(down);
    expect(refused(await buildExit(w.chain, askSettle(bot.address)))).toMatchObject({
      reason: "could-not-check",
      detail: "fetch failed",
      cause: down,
      reading: "loan",
    });
    for (const [reading, failing] of [
      ["config", w.configAddress],
      ["card", w.metadataAddress],
      ["policy", POLICY],
      ["blockhash", "blockhash"],
    ] as const) {
      w.failWith(down, failing);
      expect(refused(await buildExit(w.chain, askSettle(bot.address)))).toMatchObject({
        reason: "could-not-check",
        cause: down,
        reading,
      });
    }
  });
});

describe("the rule set of a pNFT", () => {
  const refusedBy = (failedProgram?: Address): RuleSetSimulation => ({
    ok: false,
    error: "simulation failed",
    programError: "Refused",
    ...(failedProgram ? { failedProgram } : {}),
  });

  it("passes the one the Metadata names, without simulating", async () => {
    const w = await world({ standard: "pnft" });
    const exit = built(await buildExit(w.chain, ask("forfeit", bot.address)));
    expect(exit.notes.ruleSet).toEqual({ kind: "named", ruleSet: FOUNDATION_RULE_SET_ADDRESS });
    expect(w.simulated).toEqual([]);
  });

  it("passes none when the Metadata names none", async () => {
    const w = await world({ standard: "pnft", metadata: namingNoRuleSet() });
    const exit = built(await buildExit(w.chain, ask("forfeit", bot.address)));
    expect(exit.notes.ruleSet).toEqual({ kind: "none" });
    expect(touches(w.instructionsOf(exit.transaction).at(-1), FOUNDATION_RULE_SET_ADDRESS)).toBe(false);
    expect(w.simulated).toEqual([]);
  });

  it("guesses the Foundation's when the Metadata has an unknown shape and the network accepts it", async () => {
    const w = await world({ standard: "pnft", metadata: unknownShape() });
    const exit = built(await buildExit(w.chain, ask("reclaim", player.address)));
    expect(exit.notes.ruleSet).toEqual({ kind: "guessed", ruleSet: FOUNDATION_RULE_SET_ADDRESS });
    expect(w.simulated).toHaveLength(1);
    expect(w.simulated[0]).toBe(exit.transaction);
  });

  it("moves to none only when Token Metadata or Auth Rules refused the Foundation's", async () => {
    for (const judge of [TOKEN_METADATA_PROGRAM_ADDRESS, AUTH_RULES_PROGRAM_ADDRESS]) {
      const w = await world({
        standard: "pnft",
        metadata: unknownShape(),
        simulate: (ruleSet) => (ruleSet === "foundation" ? refusedBy(judge) : { ok: true }),
      });
      const exit = built(await buildExit(w.chain, ask("reclaim", player.address)));
      expect(exit.notes.ruleSet).toEqual({ kind: "guessed", ruleSet: null });
      expect(touches(w.instructionsOf(exit.transaction).at(-1), FOUNDATION_RULE_SET_ADDRESS)).toBe(false);
      expect(w.simulated).toHaveLength(2);
    }
  });

  it("keeps the Foundation's build when the failure was another program's, and says so", async () => {
    const w = await world({
      standard: "pnft",
      metadata: unknownShape(),
      simulate: () => refusedBy(KASOR_PROGRAM_ADDRESS),
    });
    const exit = built(await buildExit(w.chain, ask("reclaim", player.address)));
    expect(exit.notes.ruleSet).toEqual({
      kind: "guessed",
      ruleSet: FOUNDATION_RULE_SET_ADDRESS,
      failedElsewhere: refusedBy(KASOR_PROGRAM_ADDRESS),
    });
    expect(touches(w.instructionsOf(exit.transaction).at(-1), FOUNDATION_RULE_SET_ADDRESS)).toBe(true);
    expect(w.simulated).toHaveLength(1);
  });

  it("says the Card cannot be moved when both were refused, with each refusal", async () => {
    const w = await world({
      standard: "pnft",
      metadata: unknownShape(),
      simulate: () => refusedBy(TOKEN_METADATA_PROGRAM_ADDRESS),
    });
    const result = refused(await buildExit(w.chain, ask("reclaim", player.address)));
    expect(result).toMatchObject({ reason: "cannot-be-moved", standard: "pnft", guessingRuleSet: true });
    expect(result.reason === "cannot-be-moved" && result.failures.map((f) => f.ruleSet)).toEqual([
      FOUNDATION_RULE_SET_ADDRESS,
      null,
    ]);
  });

  it("says it could not check when the simulation could not be asked", async () => {
    const down = new Error("simulation unavailable");
    const w = await world({
      standard: "pnft",
      metadata: unknownShape(),
      simulate: () => {
        throw down;
      },
    });
    const result = refused(await buildExit(w.chain, ask("reclaim", player.address)));
    expect(result).toMatchObject({ reason: "could-not-check", guessingRuleSet: true, reading: "simulation" });
    expect(result.reason === "could-not-check" && result.cause).toBe(down);
  });
});

describe("the one lookup-table rule", () => {
  it("uses our table for the standard when it loads", async () => {
    const w = await world({ standard: "legacy" });
    const exit = built(await buildExit(w.chain, ask("reclaim", player.address)));
    expect(exit.notes.lookupTable).toEqual({ state: "used" });
    expect(lookupsOf(exit.transaction)).toEqual([PNFT_TABLE]);
  });

  it("goes without it when it cannot be loaded and the transaction fits", async () => {
    for (const tables of ["none", "throws"] as const) {
      const w = await world({ standard: "pnft", tables });
      const exit = built(await buildExit(w.chain, ask("reclaim", player.address)));
      expect(exit.notes.lookupTable.state).toBe("unloadable");
      expect(lookupsOf(exit.transaction)).toEqual([]);
      expect(transactionSize(exit.transaction)).toBeLessThanOrEqual(PACKET_LIMIT);
    }
  });

  it("carries why the table could not be loaded", async () => {
    const w = await world({ standard: "pnft", tables: "throws" });
    const exit = built(await buildExit(w.chain, ask("reclaim", player.address)));
    expect(exit.notes.lookupTable).toMatchObject({
      state: "unloadable",
      error: new Error("the table could not be read"),
    });
  });

  it("says the transaction does not fit when the table cannot be loaded and it is needed", async () => {
    const w = await world({ standard: "pnft", tables: "none" });
    const result = refused(await buildExit(w.chain, askSettle(bot.address)));
    expect(result).toMatchObject({ reason: "does-not-fit", lookupTable: { state: "unloadable" } });
    expect(result.reason === "does-not-fit" && result.size).toBeGreaterThan(PACKET_LIMIT);
  });

  it("says the transaction does not fit when it is too large even with the table", async () => {
    const w = await world();
    const result = refused(
      await buildExit(
        w.chain,
        ask("reclaim", player.address, { first: { instructions: [swapInstruction(1_200)] } }),
      ),
    );
    expect(result).toMatchObject({ reason: "does-not-fit", lookupTable: { state: "used" } });
  });

  it("a Core Settle carrying the longest memo a Core Draw accepts fits a packet through our table", async () => {
    expect(MEMO_MAX_LEN).toBe(256);
    const sizes: number[] = [];
    for (const by of [bot.address, player.address]) {
      const w = await world();
      const exit = built(await buildExit(w.chain, askSettle(by, MEMO_MAX_LEN)));
      expect(exit.notes.lookupTable).toEqual({ state: "used" });
      sizes.push(transactionSize(exit.transaction));
    }
    expect(sizes).toEqual([1_052, 1_093]);
    expect(Math.max(...sizes)).toBeLessThanOrEqual(PACKET_LIMIT);
  });

  it("says our table was not needed when the Exit names none of its addresses", async () => {
    const w = await world({ standard: "pnft", tables: "unrelated" });
    const exit = built(await buildExit(w.chain, ask("reclaim", player.address)));
    expect(exit.notes.lookupTable).toEqual({ state: "not-needed" });
    expect(lookupsOf(exit.transaction)).toEqual([]);
  });

  it("still uses the tables of the instructions run first when ours cannot be loaded", async () => {
    const w = await world({ tables: "none" });
    const exit = built(
      await buildExit(
        w.chain,
        ask("reclaim", player.address, {
          first: { instructions: [swapInstruction()], computeUnits: 100_000, lookupTables: THEIR_TABLES },
        }),
      ),
    );
    expect(lookupsOf(exit.transaction)).toEqual([THEIR_TABLE]);
  });
});

describe("the compute budget with instructions in front", () => {
  it("never asks for more than a transaction may use", async () => {
    const w = await world({ standard: "pnft" });
    const exit = built(
      await buildExit(
        w.chain,
        ask("reclaim", player.address, {
          first: { instructions: [swapInstruction()], computeUnits: 1_300_000, unitPrice: 1_000n },
        }),
      ),
    );
    const instructions = w.instructionsOf(exit.transaction);
    expect(limitOf(instructions[0])).toBe(1_400_000);
    expect(priceOf(instructions[1])).toBe(928n);
  });

  it("sets no price when the instructions in front set none", async () => {
    const w = await world();
    const exit = built(
      await buildExit(
        w.chain,
        ask("reclaim", player.address, {
          first: { instructions: [swapInstruction()], computeUnits: 147_000 },
        }),
      ),
    );
    const instructions = w.instructionsOf(exit.transaction);
    expect(limitOf(instructions[0])).toBe(297_000);
    expect(instructions.filter(isBudget)).toHaveLength(1);
  });

  it("puts a Player's USDC account creation between the instructions in front and her Settle", async () => {
    const w = await world();
    const exit = built(
      await buildExit(w.chain, {
        ...askSettle(player.address),
        first: { instructions: [swapInstruction()], computeUnits: 50_000 },
      }),
    );
    const instructions = w.instructionsOf(exit.transaction);
    expect(limitOf(instructions[0])).toBe(450_000);
    expect(instructions.map((ix) => ix.programAddress)).toEqual([
      COMPUTE_BUDGET_PROGRAM_ADDRESS,
      SWAP_PROGRAM,
      ASSOCIATED_TOKEN_PROGRAM_ADDRESS,
      ED25519,
      KASOR_PROGRAM_ADDRESS,
    ]);
  });

  it("treats an empty list in front as nothing in front", async () => {
    const w = await world();
    const exit = built(
      await buildExit(w.chain, ask("reclaim", player.address, { first: { instructions: [] } })),
    );
    expect(w.instructionsOf(exit.transaction)).toHaveLength(1);
  });

  it("throws for a caller that passes its own compute budget in front: that is a bug, not a state of the chain", async () => {
    const w = await world();
    await expect(
      buildExit(
        w.chain,
        ask("reclaim", player.address, {
          first: { instructions: [getSetComputeUnitLimitInstruction({ units: 1 })] },
        }),
      ),
    ).rejects.toThrow("compute budget");
  });
});

describe("signing a built Exit", () => {
  it("signs with the signers given and leaves no slot empty", async () => {
    const w = await world();
    const exit = built(await buildExit(w.chain, ask("forfeit", bot.address)));
    expect(Object.values(exit.transaction.signatures)).toEqual([null]);
    const signed = await signExit(exit, [bot]);
    expect(signed.signatures[bot.address]).toHaveLength(64);
    expect(signed.messageBytes).toBe(exit.transaction.messageBytes);
  });

  it("throws naming the signer that is missing", async () => {
    const w = await world();
    const exit = built(await buildExit(w.chain, ask("reclaim", player.address)));
    await expect(signExit(exit, [bot])).rejects.toThrow(player.address);
    await expect(signExit(exit, [])).rejects.toThrow(player.address);
  });

  it("does not ask a signer the Exit does not name", async () => {
    const w = await world();
    const exit = built(await buildExit(w.chain, ask("forfeit", bot.address)));
    const signed = await signExit(exit, [player, bot]);
    expect(Object.keys(signed.signatures)).toEqual([bot.address]);
  });
});
