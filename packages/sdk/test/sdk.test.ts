import {
  type AccountSignerMeta,
  type Address,
  address,
  generateKeyPairSigner,
  type Instruction,
  lamports,
  type TransactionSigner,
} from "@solana/kit";
import { decodeAddressLookupTable } from "@solana-program/address-lookup-table";
import type { LiteSVM } from "litesvm";
import { describe, expect, it } from "vitest";
import {
  buildSignedTransaction,
  CARD_MARGIN_PROGRAM_ADDRESS,
  decodeConfig,
  findConfigPda,
  findPoolAuthorityPda,
  findPoolTokenAddress,
  findProgramDataAddress,
  getCreateLookupTableInstructions,
  getFundPoolInstructionAsync,
  getInitializeInstructionAsync,
  getLookupTableAddresses,
  getSetPausedInstruction,
  getSetTreasuryInstructionAsync,
  transactionSize,
} from "../src";
import {
  CC_PROGRAM,
  fixtureAccount,
  newSvm,
  POLICY,
  send,
  setTokenAccount,
  tokenBalance,
  USDC,
  USDC_MINT,
  usdcAccountOf,
} from "./litesvm";

const LIMITS = {
  maxDrawBps: 7_500,
  feeBps: 100,
  minDraw: 10n * USDC,
  maxLoan: 200n * USDC,
  maxOutstanding: 1_000n * USDC,
  windowBufferSecs: 4n * 3_600n,
  minTimeLeftSecs: 2n * 3_600n,
  maxWindowSecs: 72n * 3_600n,
  longestLoanSecs: null,
};

async function setup() {
  const admin = await generateKeyPairSigner();
  const svm = await newSvm(admin.address);
  const attestor = await generateKeyPairSigner();
  svm.airdrop(admin.address, lamports(10_000_000_000n));
  const adminToken = await usdcAccountOf(admin.address);
  setTokenAccount(svm, adminToken, admin.address, 500n * USDC);
  const poolToken = await findPoolTokenAddress(USDC_MINT);
  const initialize = await getInitializeInstructionAsync({
    admin,
    programData: await findProgramDataAddress(),
    usdcMint: USDC_MINT,
    poolToken,
    ccProgram: CC_PROGRAM,
    ccPolicy: POLICY,
    attestor: attestor.address,
    limits: LIMITS,
  });
  const treasury = await generateKeyPairSigner();
  svm.airdrop(treasury.address, lamports(1_000_000_000n));
  const setTreasury = await getSetTreasuryInstructionAsync({ admin, treasury });
  await send(svm, admin, [initialize, setTreasury]);
  return { svm, admin, attestor, adminToken, poolToken };
}

describe("generated client", () => {
  it("initializes the Config and funds the Pool", async () => {
    const { svm, admin, attestor, adminToken, poolToken } = await setup();
    const fund = await getFundPoolInstructionAsync({
      admin,
      adminToken,
      poolToken,
      usdcMint: USDC_MINT,
      amount: 120n * USDC,
    });
    await send(svm, admin, [fund]);

    const [configAddress] = await findConfigPda();
    const config = fetchConfigFrom(svm, configAddress).data;
    expect(config.admin).toBe(admin.address);
    expect(config.attestor).toBe(attestor.address);
    expect(config.limits).toEqual({ ...LIMITS, longestLoanSecs: { __option: "None" } });
    expect(config.funded).toBe(120n * USDC);
    expect(config.nextLoanNumber).toBe(1n);
    expect(tokenBalance(svm, poolToken)).toBe(120n * USDC);
  });
});

function fetchConfigFrom(svm: LiteSVM, configAddress: Address) {
  const account = svm.getAccount(configAddress);
  if (!account.exists) throw new Error("no Config");
  return decodeConfig(account);
}

async function perpOrderAccounts() {
  const keys = await Promise.all(Array.from({ length: 14 }, () => generateKeyPairSigner()));
  return { shared: keys.slice(0, 6).map((k) => k.address), perOrder: keys.slice(6).map((k) => k.address) };
}

async function drawShapedInstructions(
  player: TransactionSigner,
  attestor: TransactionSigner,
  perp: Awaited<ReturnType<typeof perpOrderAccounts>>,
) {
  const ed25519 = address("Ed25519SigVerify111111111111111111111111111");
  const [config] = await findConfigPda();
  const [poolAuthority] = await findPoolAuthorityPda();
  const poolToken = await findPoolTokenAddress(USDC_MINT);
  const perCard = await Promise.all([
    generateKeyPairSigner(),
    generateKeyPairSigner(),
    generateKeyPairSigner(),
  ]);
  const shared = await getLookupTableAddresses({
    usdcMint: USDC_MINT,
    ccPolicy: POLICY,
    laneTreasury: fixtureAccount("lane_treasury").address,
    rentVault: fixtureAccount("rent_vault").address,
    collection: fixtureAccount("collection").address,
    extra: perp.shared,
  });
  const readonly = (a: Address) => ({ address: a, role: 0 as const });
  const draw: Instruction = {
    programAddress: CARD_MARGIN_PROGRAM_ADDRESS,
    accounts: [
      { address: player.address, role: 3 as const, signer: player } as AccountSignerMeta,
      { address: attestor.address, role: 2 as const, signer: attestor } as AccountSignerMeta,
      { address: config, role: 1 as const },
      { address: poolAuthority, role: 0 as const },
      { address: poolToken, role: 1 as const },
      ...perCard.map((k) => ({ address: k.address, role: 1 as const })),
      ...shared
        .filter((a) => ![CARD_MARGIN_PROGRAM_ADDRESS, config, poolAuthority, poolToken].includes(a))
        .map(readonly),
    ],
    data: new Uint8Array(40),
  };
  const verify: Instruction = { programAddress: ed25519, data: new Uint8Array(144) };
  const order: Instruction = {
    programAddress: perp.shared[0],
    accounts: [...perp.shared.slice(1), ...perp.perOrder].map((a, i) => ({
      address: a,
      role: (i % 2 ? 1 : 0) as 0 | 1,
    })),
    data: new Uint8Array(60),
  };
  return { instructions: [verify, draw, order], shared };
}

describe("lookup table", () => {
  it("creates a table on chain, then a transaction that uses it is smaller and runs", async () => {
    const { svm, admin, attestor, adminToken, poolToken } = await setup();

    const perp = await perpOrderAccounts();
    const addresses = await getLookupTableAddresses({
      usdcMint: USDC_MINT,
      ccPolicy: POLICY,
      laneTreasury: fixtureAccount("lane_treasury").address,
      rentVault: fixtureAccount("rent_vault").address,
      collection: fixtureAccount("collection").address,
      extra: perp.shared,
    });
    const recentSlot = svm.getSlotHashes()[0].slot;
    const { lookupTable, instructions } = await getCreateLookupTableInstructions({
      authority: admin,
      payer: admin,
      recentSlot,
      addresses,
    });
    await send(svm, admin, instructions);
    svm.warpToSlot(recentSlot + 1n);

    const account = svm.getAccount(lookupTable);
    if (!account.exists) throw new Error("table not created");
    const table = decodeAddressLookupTable(account).data;
    expect(table.addresses).toEqual(addresses);

    const lookupTables = { [lookupTable]: table.addresses };
    const { instructions: drawShaped } = await drawShapedInstructions(admin, attestor, perp);
    const withoutTable = await sizeOf(svm, admin, drawShaped);
    const withTable = await sizeOf(svm, admin, drawShaped, lookupTables);
    console.log(
      `Stand-in Draw plus perp order: ${withoutTable} bytes without a table, ${withTable} with one`,
    );
    expect(withoutTable).toBeGreaterThan(1_232);
    expect(withTable).toBeLessThanOrEqual(1_232);

    const pause = getSetPausedInstruction({ admin, config: (await findConfigPda())[0], paused: true });
    const fund = await getFundPoolInstructionAsync({
      admin,
      adminToken,
      poolToken,
      usdcMint: USDC_MINT,
      amount: 25n * USDC,
    });
    const { transaction } = await send(svm, admin, [pause, fund], lookupTables);
    expect(transactionSize(transaction)).toBeLessThan(await sizeOf(svm, admin, [pause, fund]));
    expect(tokenBalance(svm, poolToken)).toBe(25n * USDC);
  });
});

async function sizeOf(
  svm: LiteSVM,
  feePayer: TransactionSigner,
  instructions: Instruction[],
  lookupTables?: Record<Address, Address[]>,
) {
  const tx = await buildSignedTransaction({
    feePayer,
    instructions,
    blockhash: { blockhash: svm.latestBlockhash(), lastValidBlockHeight: 0n },
    lookupTables,
    skipSizeCheck: true,
  });
  return transactionSize(tx);
}
