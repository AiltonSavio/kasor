import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import {
  type Address,
  address,
  generateKeyPair,
  generateKeyPairSigner,
  getAddressDecoder,
  getAddressEncoder,
  getAddressFromPublicKey,
  getBase64Encoder,
  lamports,
} from "@solana/kit";
import type { LiteSVM } from "litesvm";
import { describe, expect, it } from "vitest";
import {
  buildSignedTransaction,
  decodeConfig,
  decodeLoan,
  decodePnftMetadata,
  findConfigPda,
  findLegacyAddresses,
  findPnftTokenAddress,
  findPoolTokenAddress,
  findProgramDataAddress,
  forfeitStart,
  getCreateLookupTableInstructions,
  getDepositLegacyInstructions,
  getDrawLegacyInstructions,
  getForfeitLegacyInstructions,
  getFundPoolInstructionAsync,
  getInitializeInstructionAsync,
  getPnftLookupTableAddresses,
  getReclaimLegacyInstructions,
  getSetTreasuryInstructionAsync,
  getSettleLegacyInstructions,
  isCollectorCryptLegacyCard,
  LoanState,
  policyRentDestination,
  STANDARD_LEGACY,
  TERMS_VERSION,
  TOKEN_METADATA_PROGRAM_ADDRESS,
  transactionSize,
} from "../src";
import {
  CC_PROGRAM,
  newSvm,
  POLICY,
  send,
  setTokenAccount,
  tokenBalance,
  USDC,
  USDC_MINT,
  usdcAccountOf,
} from "./litesvm";
import { testQuote } from "./quote";

const here = (p: string) => fileURLToPath(new URL(p, import.meta.url));
const fixtures = here("../../../programs/card_margin/tests/fixtures/");
const legacyFixtures = `${fixtures}legacy/`;

interface FlatAccount {
  pubkey: string;
  owner: string;
  lamports: number;
  data: string;
}

const flat = (path: string): FlatAccount => JSON.parse(readFileSync(path, "utf8"));
const legacy = (name: string) => flat(`${legacyFixtures}${name}.mainnet.json`);
const bytesOf = (account: FlatAccount) => new Uint8Array(getBase64Encoder().encode(account.data));

function place(svm: LiteSVM, account: FlatAccount, patch?: (data: Uint8Array) => void) {
  const data = bytesOf(account);
  patch?.(data);
  svm.setAccount({
    address: address(account.pubkey),
    data,
    executable: false,
    lamports: lamports(BigInt(account.lamports)),
    programAddress: address(account.owner),
    space: BigInt(data.length),
  });
}

const CARD = address(legacy("legacy_mint").pubkey);
const MAINNET = {
  destinationOwner: address("HiGHqwYddP5N2waqUmXPdaASpMpUEvfqPr2fSawctEb"),
  treasury: address(legacy("treasury").pubkey),
};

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

/**
 * A pool, a Treasury and the real mainnet legacy Card `Ev4HXPM5…` held by a fresh Player, on mainnet's `cc_buyback`,
 * policy and Token Metadata. Patched, as in the program's `tests/common/legacy.rs`: the policy's quote signer and payment
 * mint (bytes 1164..1196, the test USDC), and the mainnet treasury account's mint.
 */
async function legacyWorld() {
  const quoteKeys = await generateKeyPair();
  const admin = await generateKeyPairSigner();
  const attestor = await generateKeyPairSigner();
  const player = await generateKeyPairSigner();
  const treasury = await generateKeyPairSigner();
  const svm = await newSvm(admin.address);
  svm.addProgramFromFile(CC_PROGRAM, `${legacyFixtures}cc_buyback.mainnet.so`);
  svm.addProgramFromFile(TOKEN_METADATA_PROGRAM_ADDRESS, `${legacyFixtures}mpl_token_metadata.mainnet.so`);
  const usdc = getAddressEncoder().encode(USDC_MINT);
  const signer = getAddressEncoder().encode(await getAddressFromPublicKey(quoteKeys.publicKey));
  const policy = legacy("policy");
  expect(address(policy.pubkey)).toBe(POLICY);
  place(svm, policy, (d) => {
    d.set(signer, 72);
    d.set(usdc, 1_164);
  });
  const policyData = bytesOf(policy);
  const rentDestination = policyRentDestination(policyData);
  place(svm, legacy("treasury"), (d) => d.set(usdc, 0));
  place(svm, legacy("rent_vault"));
  for (const name of ["legacy_mint", "legacy_metadata", "legacy_edition"]) place(svm, legacy(name));
  for (const who of [admin, player, treasury]) svm.airdrop(who.address, lamports(10_000_000_000n));
  const a = await findLegacyAddresses({ card: CARD, player: player.address });
  const cardAccount = new Uint8Array(165);
  cardAccount.set(getAddressEncoder().encode(CARD), 0);
  cardAccount.set(getAddressEncoder().encode(player.address), 32);
  new DataView(cardAccount.buffer).setBigUint64(64, 1n, true);
  cardAccount[108] = 1;
  svm.setAccount({
    address: a.playerToken,
    data: cardAccount,
    executable: false,
    lamports: lamports(2_039_280n),
    programAddress: address("TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA"),
    space: 165n,
  });

  const adminToken = await usdcAccountOf(admin.address);
  setTokenAccount(svm, adminToken, admin.address, 500n * USDC);
  const playerUsdc = await usdcAccountOf(player.address);
  setTokenAccount(svm, playerUsdc, player.address, 0n);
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
  const setTreasury = await getSetTreasuryInstructionAsync({ admin, treasury });
  await send(svm, admin, [initialize, setTreasury]);
  await send(svm, admin, [
    await getFundPoolInstructionAsync({
      admin,
      adminToken,
      poolToken,
      usdcMint: USDC_MINT,
      amount: 300n * USDC,
    }),
  ]);

  // The pNFT lookup table serves the legacy transactions: Collector Crypt's devnet entries plus ours.
  const cc = bytesOf(flat(`${fixtures}pnft/cc_lookup_table.devnet.json`));
  const entries: Address[] = [];
  for (let at = 56; at + 32 <= cc.length; at += 32)
    entries.push(getAddressDecoder().decode(cc.subarray(at, at + 32)));
  const addresses = await getPnftLookupTableAddresses({
    collectorCryptEntries: entries,
    usdcMint: USDC_MINT,
    rentVault: address(legacy("rent_vault").pubkey),
  });
  const recentSlot = svm.getSlotHashes()[0].slot;
  const created = await getCreateLookupTableInstructions({
    authority: admin,
    payer: admin,
    recentSlot,
    addresses,
  });
  await send(svm, admin, created.instructions);
  svm.warpToSlot(recentSlot + 1n);
  const lookupTables = { [created.lookupTable]: addresses };
  return {
    svm,
    admin,
    attestor,
    player,
    treasury,
    quoteKeys,
    playerUsdc,
    poolToken,
    rentDestination,
    lookupTables,
    a,
  };
}

type World = Awaited<ReturnType<typeof legacyWorld>>;

async function sizeOf(
  svm: LiteSVM,
  feePayer: World["player"],
  instructions: never[] | unknown[],
  lookupTables?: World["lookupTables"],
) {
  return transactionSize(
    await buildSignedTransaction({
      feePayer,
      instructions: instructions as never,
      blockhash: { blockhash: svm.latestBlockhash(), lastValidBlockHeight: 0n },
      lookupTables,
      skipSizeCheck: true,
    }),
  );
}

async function depositAndDraw(w: World) {
  const { svm, player, attestor, a, lookupTables } = w;
  const deposited = await send(svm, player, await getDepositLegacyInstructions({ player, card: CARD }));
  console.log(`legacy Deposit: ${deposited.result.computeUnitsConsumed()} compute units`);
  expect(tokenBalance(svm, a.custodyToken)).toBe(1n);
  const now = svm.getClock().unixTimestamp;
  const quote = await testQuote(
    w.quoteKeys,
    a.custody,
    CARD,
    50n * USDC,
    now + 600n,
    4242n,
    undefined,
    MAINNET,
  );
  const draw = await getDrawLegacyInstructions({
    player,
    attestor,
    card: CARD,
    ccPolicy: POLICY,
    usdcMint: USDC_MINT,
    playerToken: w.playerUsdc,
    expectedLoanNumber: 1n,
    termsVersion: TERMS_VERSION,
    maxFee: 300_000n,
    minDeadline: now + 68n * 3_600n,
    principal: 30n * USDC,
    quote,
    windowEnd: now + 72n * 3_600n,
  });
  const sized = await sizeOf(svm, player, draw, lookupTables);
  console.log(
    `legacy Draw: ${await sizeOf(svm, player, draw)} bytes without a lookup table, ${sized} with ours`,
  );
  expect(sized).toBeLessThanOrEqual(1_232);
  await send(svm, player, draw, lookupTables);
  expect(tokenBalance(svm, w.playerUsdc)).toBe(30n * USDC);
  const loan = decodeLoan(svm.getAccount(a.loan) as never).data;
  expect(loan.state).toBe(LoanState.Drawn);
  expect(loan.standard).toBe(STANDARD_LEGACY);
  return { now, loan };
}

describe("a legacy NFT Card", () => {
  it("is recognised from its real Metadata, and a pNFT is not", () => {
    expect(isCollectorCryptLegacyCard(decodePnftMetadata(bytesOf(legacy("legacy_metadata"))))).toBe(true);
    const pnft = decodePnftMetadata(bytesOf(flat(`${fixtures}pnft/pnft_metadata.devnet.json`)));
    expect(isCollectorCryptLegacyCard(pnft)).toBe(false);
    expect(isCollectorCryptLegacyCard(null)).toBe(false);
  });
});

describe("a legacy NFT Loan through the SDK, on mainnet's cc_buyback and Token Metadata", () => {
  it.each(["the Player", "a stranger"] as const)("deposits, draws and is settled by %s", async (settler) => {
    const w = await legacyWorld();
    const { svm, player, poolToken, lookupTables, a } = w;
    const { now, loan } = await depositAndDraw(w);
    const byPlayer = settler === "the Player";
    const caller = byPlayer ? player : await generateKeyPairSigner();
    let settleTime = now;
    if (!byPlayer) {
      svm.airdrop(caller.address, lamports(1_000_000_000n));
      settleTime = loan.deadline;
      const clock = svm.getClock();
      clock.unixTimestamp = settleTime;
      svm.setClock(clock);
    }
    const quote = await testQuote(
      w.quoteKeys,
      a.custody,
      CARD,
      50n * USDC,
      settleTime + 600n,
      4243n,
      undefined,
      MAINNET,
    );
    const settle = await getSettleLegacyInstructions({
      caller,
      payer: caller,
      player: player.address,
      card: CARD,
      ccPolicy: POLICY,
      rentDestination: w.rentDestination,
      usdcMint: USDC_MINT,
      expectedLoanNumber: 1n,
      playerDestination: w.playerUsdc,
      quote,
    });
    const sized = await sizeOf(svm, caller, settle, lookupTables);
    console.log(
      `legacy Settle by ${settler}: ${await sizeOf(svm, caller, settle)} bytes without a lookup table, ${sized} with ours`,
    );
    expect(sized).toBeLessThanOrEqual(1_232);
    const settled = await send(svm, caller, settle, lookupTables);
    console.log(`legacy Settle by ${settler}: ${settled.result.computeUnitsConsumed()} compute units`);
    expect(svm.getAccount(a.loan).exists).toBe(false);
    expect(tokenBalance(svm, poolToken)).toBe(300n * USDC + 300_000n);
    expect(svm.getAccount(a.custodyToken).exists).toBe(false);
    expect(tokenBalance(svm, await findPnftTokenAddress(MAINNET.destinationOwner, CARD))).toBe(1n);
  });

  it("fits the packet with a 100-byte memo and a separate payer, and refuses a longer memo before signing", async () => {
    const w = await legacyWorld();
    const { svm, player, lookupTables, a } = w;
    const { now } = await depositAndDraw(w);
    const payer = await generateKeyPairSigner();
    svm.airdrop(payer.address, lamports(2_000_000_000n));
    const settleWith = async (memoLength: number) =>
      getSettleLegacyInstructions({
        caller: player,
        payer,
        player: player.address,
        card: CARD,
        ccPolicy: POLICY,
        rentDestination: w.rentDestination,
        usdcMint: USDC_MINT,
        expectedLoanNumber: 1n,
        playerDestination: w.playerUsdc,
        quote: await testQuote(
          w.quoteKeys,
          a.custody,
          CARD,
          50n * USDC,
          now + 600n,
          4244n,
          memoLength,
          MAINNET,
        ),
      });
    await expect(settleWith(101)).rejects.toThrow(/over the 100-byte limit/);
    const longest = await settleWith(100);
    const size = await sizeOf(svm, player, longest, lookupTables);
    console.log(`legacy Settle with a 100-byte memo and a separate payer: ${size} bytes with ours`);
    expect(size).toBeLessThanOrEqual(1_232);
    await send(svm, player, longest, lookupTables);
    expect(svm.getAccount(a.loan).exists).toBe(false);
  });

  it("reclaims a Loan that was never drawn without a Config, another wallet paying", async () => {
    const w = await legacyWorld();
    const { svm, player, a } = w;
    await send(svm, player, await getDepositLegacyInstructions({ player, card: CARD }));
    const payer = await generateKeyPairSigner();
    svm.airdrop(payer.address, lamports(1_000_000_000n));
    await send(svm, payer, [
      ...(await getReclaimLegacyInstructions({ player, payer, card: CARD, expectedLoanNumber: 1n })),
    ]);
    expect(tokenBalance(svm, a.playerToken)).toBe(1n);
    expect(svm.getAccount(a.loan).exists).toBe(false);
  });

  it("reclaims a drawn Loan, repaying the Pool", async () => {
    const w = await legacyWorld();
    const { svm, player, a, poolToken } = w;
    await depositAndDraw(w);
    setTokenAccount(svm, w.playerUsdc, player.address, 40n * USDC);
    await send(
      svm,
      player,
      await getReclaimLegacyInstructions({
        player,
        payer: player,
        card: CARD,
        expectedLoanNumber: 1n,
        repay: { usdcMint: USDC_MINT, playerUsdc: w.playerUsdc },
      }),
      w.lookupTables,
    );
    expect(tokenBalance(svm, poolToken)).toBe(300n * USDC + 300_000n);
    expect(tokenBalance(svm, a.playerToken)).toBe(1n);
  });

  it("forfeits to the Treasury after the grace period, a stranger calling", async () => {
    const w = await legacyWorld();
    const { svm, player, treasury, lookupTables, a } = w;
    const { loan } = await depositAndDraw(w);
    const caller = await generateKeyPairSigner();
    svm.airdrop(caller.address, lamports(1_000_000_000n));
    const clock = svm.getClock();
    clock.unixTimestamp = forfeitStart(loan.windowEnd, loan.drawnAt);
    svm.setClock(clock);
    const forfeit = await getForfeitLegacyInstructions({
      caller,
      player: player.address,
      card: CARD,
      treasury: treasury.address,
      usdcMint: USDC_MINT,
      expectedLoanNumber: 1n,
    });
    await send(svm, caller, forfeit, lookupTables);
    expect(svm.getAccount(a.loan).exists).toBe(false);
    expect(tokenBalance(svm, await findPnftTokenAddress(treasury.address, CARD))).toBe(1n);
    const [config] = await findConfigPda();
    expect(decodeConfig(svm.getAccount(config) as never).data.forfeitedUnpaid).toBe(30n * USDC);
  });
});
