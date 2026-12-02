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
  type TransactionSigner,
} from "@solana/kit";
import type { LiteSVM } from "litesvm";
import { describe, expect, it, vi } from "vitest";
import {
  AUTH_RULES_PROGRAM_ADDRESS,
  buildSignedTransaction,
  COLLECTOR_CRYPT_PNFT_COLLECTION,
  decodeConfig,
  decodeLoan,
  decodeNamedRuleSet,
  decodePnftMetadata,
  FOUNDATION_RULE_SET_ADDRESS,
  findConfigPda,
  findPnftAddresses,
  findPnftEditionAddress,
  findPnftMetadataAddress,
  findPnftTokenAddress,
  findPoolTokenAddress,
  findProgramDataAddress,
  findTokenRecordAddress,
  forfeitStart,
  getCreateLookupTableInstructions,
  getDepositPnftInstructions,
  getDrawPnftInstructions,
  getForfeitPnftInstructions,
  getFundPoolInstructionAsync,
  getInitializeInstructionAsync,
  getPnftLookupTableAddresses,
  getReclaimPnftInstructions,
  getSetTreasuryInstructionAsync,
  getSettlePnftInstructions,
  LoanState,
  latestRuleSetRevision,
  policyRentDestination,
  STANDARD_PNFT,
  TERMS_VERSION,
  TOKEN_METADATA_PROGRAM_ADDRESS,
  TOKEN_STANDARD_PROGRAMMABLE_NFT,
  TransactionTooLargeError,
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
const pnftFixtures = here("../../../programs/card_margin/tests/fixtures/pnft/");
const cluster = process.env.PNFT_CLUSTER ?? "devnet";

interface FlatAccount {
  pubkey: string;
  owner: string;
  lamports: number;
  data: string;
}

function flat(file: string): FlatAccount {
  return JSON.parse(readFileSync(`${pnftFixtures}${file}.json`, "utf8"));
}

function bytes(file: string): Uint8Array {
  return new Uint8Array(getBase64Encoder().encode(flat(file).data));
}

function setFlat(svm: LiteSVM, key: Address, file: string, patch?: (data: Uint8Array) => void) {
  const account = flat(file);
  const data = bytes(file);
  patch?.(data);
  svm.setAccount({
    address: key,
    data,
    executable: false,
    lamports: lamports(BigInt(account.lamports)),
    programAddress: address(account.owner),
    space: BigInt(data.length),
  });
}

const MINT = address(flat("pnft_mint.devnet").pubkey);

describe("the pNFT addresses and decoders", () => {
  it("derive the fixture pNFT's own accounts", async () => {
    expect(await findPnftMetadataAddress(MINT)).toBe(flat("pnft_metadata.devnet").pubkey);
    expect(await findPnftEditionAddress(MINT)).toBe(flat("pnft_master_edition.devnet").pubkey);
    // The fixture token account's owner is at bytes 32..64.
    const originalHolder = getAddressDecoder().decode(bytes("pnft_token_account.devnet").subarray(32, 64));
    const token = await findPnftTokenAddress(originalHolder, MINT);
    expect(token).toBe(flat("pnft_token_account.devnet").pubkey);
    expect(await findTokenRecordAddress(MINT, token)).toBe(flat("pnft_token_record.devnet").pubkey);
  });

  it("decode the real Metadata as the program does", () => {
    const facts = decodePnftMetadata(bytes("pnft_metadata.devnet"));
    expect(facts).toEqual({
      mint: MINT,
      tokenStandard: TOKEN_STANDARD_PROGRAMMABLE_NFT,
      collection: { verified: true, key: COLLECTOR_CRYPT_PNFT_COLLECTION },
      hasCollectionDetails: false,
      hasProgrammableConfig: true,
      ruleSet: FOUNDATION_RULE_SET_ADDRESS,
    });
  });

  it("refuse what the program refuses", () => {
    const good = bytes("pnft_metadata.devnet");
    expect(decodePnftMetadata(good.subarray(0, 200))).toBeNull();
    const wrongKey = new Uint8Array(good);
    wrongKey[0] = 5;
    expect(decodePnftMetadata(wrongKey)).toBeNull();
    const longName = new Uint8Array(good);
    new DataView(longName.buffer).setUint32(65, 33, true);
    expect(decodePnftMetadata(longName)).toBeNull();
    // The program-side vectors: a rule set option tag of 2 and a configuration variant of 1.
    const tag = ruleSetTagOffset(good);
    const badTag = new Uint8Array(good);
    badTag[tag] = 2;
    expect(decodePnftMetadata(badTag)).toBeNull();
    const badVariant = new Uint8Array(good);
    badVariant[tag - 1] = 1;
    expect(decodePnftMetadata(badVariant)).toBeNull();
    const none = new Uint8Array(good);
    none[tag] = 0;
    expect(decodePnftMetadata(none)?.ruleSet).toBeNull();
  });

  // One file of cases, read by this test and by the program's Rust test, so a change on either side fails the other.
  it("lenient exit reader: gives the answers in lenient-rule-set-vectors.json", () => {
    const base = bytes("pnft_metadata.devnet");
    const at = metadataOffsets(base);
    const anchors: Record<string, number> = {
      start: 0,
      tokenStandard: at.tokenStandard,
      collection: at.collection,
      uses: at.uses,
      programmableConfig: at.programmableConfig,
      ruleSetTag: ruleSetTagOffset(base),
      end: base.length,
    };
    const vectors = JSON.parse(readFileSync(here("./fixtures/lenient-rule-set-vectors.json"), "utf8")) as {
      vectors: {
        name: string;
        mutations: {
          set?: [string, number, number];
          truncate?: [string, number];
          append?: [number, number];
        }[];
        expected: "foundation" | "none" | "unknown";
        strictDecodes: boolean;
      }[];
    };
    expect(vectors.vectors.length).toBeGreaterThanOrEqual(11);
    for (const vector of vectors.vectors) {
      let d = new Uint8Array(base);
      for (const m of vector.mutations) {
        const anchor = (name: string) => {
          const at = anchors[name];
          if (at === undefined) throw new Error(`${vector.name}: no anchor named ${name}`);
          return at;
        };
        if (m.set) d[anchor(m.set[0]) + m.set[1]] = m.set[2];
        else if (m.truncate) d = d.slice(0, anchor(m.truncate[0]) + m.truncate[1]);
        else if (m.append) d = Uint8Array.from([...d, ...new Array(m.append[0]).fill(m.append[1])]);
      }
      const expected =
        vector.expected === "foundation"
          ? { kind: "some", key: FOUNDATION_RULE_SET_ADDRESS }
          : { kind: vector.expected };
      expect(decodeNamedRuleSet(d), vector.name).toEqual(expected);
      expect(decodePnftMetadata(d) !== null, `${vector.name}: strict decoder`).toBe(vector.strictDecodes);
    }
  });

  it("refuse invalid UTF-8 and an invalid creator flag, as Metaplex does", () => {
    const good = bytes("pnft_metadata.devnet");
    for (const at of [69, 69 + 32 + 4, 69 + 32 + 4 + 10 + 4]) {
      const bad = new Uint8Array(good);
      bad[at] = 0xff;
      expect(decodePnftMetadata(bad)).toBeNull();
    }
    // Creators: one creator with verified byte 0, 1 and 2 inserted where the fixture has none.
    const view = new DataView(good.buffer, good.byteOffset);
    let o = 65;
    for (let i = 0; i < 3; i++) o += 4 + view.getUint32(o, true);
    o += 2;
    const withCreator = (verified: number) => {
      const creator = new Uint8Array(34);
      creator[32] = verified;
      creator[33] = 100;
      const after = good[o] === 1 ? o + 1 + 4 + view.getUint32(o + 1, true) * 34 : o + 1;
      const count = new Uint8Array(5);
      count[0] = 1;
      new DataView(count.buffer).setUint32(1, 1, true);
      return new Uint8Array([...good.subarray(0, o), ...count, ...creator, ...good.subarray(after)]);
    };
    expect(decodePnftMetadata(withCreator(0))).not.toBeNull();
    expect(decodePnftMetadata(withCreator(1))).not.toBeNull();
    expect(decodePnftMetadata(withCreator(2))).toBeNull();
  });

  it("read the latest revision of the rule set on both clusters, and refuse a malformed account", () => {
    expect(latestRuleSetRevision(bytes("rule_set.devnet"))).toBe(2);
    expect(latestRuleSetRevision(bytes("rule_set.mainnet"))).toBe(8);
    const good = bytes("rule_set.devnet");
    expect(() => latestRuleSetRevision(good.subarray(0, 8))).toThrow(/not a rule set account/);
    const wrongKey = new Uint8Array(good);
    wrongKey[0] = 2;
    expect(() => latestRuleSetRevision(wrongKey)).toThrow(/not a rule set account/);
    const wrongCount = new Uint8Array(good);
    const mapAt = Number(new DataView(good.buffer, good.byteOffset).getBigUint64(1, true));
    new DataView(wrongCount.buffer).setUint32(mapAt + 1, 4, true);
    expect(() => latestRuleSetRevision(wrongCount)).toThrow(/does not match its count/);
  });

  it("read the rent destination from the policy's bytes 1676..1708", () => {
    const policy = new Uint8Array(1_932);
    policy.set(new Uint8Array(32).fill(7), 1_676);
    expect(policyRentDestination(policy)).toBe(getAddressDecoder().decode(new Uint8Array(32).fill(7)));
    expect(() => policyRentDestination(new Uint8Array(100))).toThrow(/wrong length/);
  });
});

function metadataOffsets(data: Uint8Array) {
  // Walk the fields as the program does.
  const view = new DataView(data.buffer, data.byteOffset);
  let o = 1 + 32 + 32;
  for (let i = 0; i < 3; i++) o += 4 + view.getUint32(o, true);
  o += 2;
  o += data[o] === 1 ? 1 + 4 + view.getUint32(o + 1, true) * 34 : 1;
  o += 2;
  o += data[o] === 1 ? 2 : 1;
  const tokenStandard = o;
  o += data[o] === 1 ? 2 : 1;
  const collection = o;
  o += data[o] === 1 ? 34 : 1;
  const uses = o;
  o += data[o] === 1 ? 18 : 1;
  o += data[o] === 1 ? 10 : 1;
  return { tokenStandard, collection, uses, programmableConfig: o };
}

/** The rule set option tag follows the configuration's tag and variant byte. */
function ruleSetTagOffset(data: Uint8Array): number {
  return metadataOffsets(data).programmableConfig + 2;
}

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

/** A pool, a Treasury, a quote signer and a pNFT held by a fresh Player, on the real Metaplex binaries of one cluster. */
async function pnftWorld() {
  const quoteKeys = await generateKeyPair();
  const admin = await generateKeyPairSigner();
  const attestor = await generateKeyPairSigner();
  const player = await generateKeyPairSigner();
  const treasury = await generateKeyPairSigner();
  const svm = await newSvm(admin.address, await getAddressFromPublicKey(quoteKeys.publicKey));
  svm.addProgramFromFile(TOKEN_METADATA_PROGRAM_ADDRESS, `${pnftFixtures}mpl_token_metadata.${cluster}.so`);
  svm.addProgramFromFile(AUTH_RULES_PROGRAM_ADDRESS, `${pnftFixtures}mpl_token_auth_rules.${cluster}.so`);
  for (const who of [admin, player, treasury]) svm.airdrop(who.address, lamports(10_000_000_000n));
  // The policy keeps three different keys at 72 (the quote signer), 104 and 1676 (the rent destination).
  const rentDestination = (await generateKeyPairSigner()).address;
  const policy = svm.getAccount(POLICY);
  if (!policy.exists) throw new Error("no policy");
  const policyData = new Uint8Array(policy.data);
  policyData.set(getAddressEncoder().encode((await generateKeyPairSigner()).address), 104);
  policyData.set(getAddressEncoder().encode(rentDestination), 1_676);
  svm.setAccount({ ...policy, data: policyData });

  const metadata = await findPnftMetadataAddress(MINT);
  const edition = await findPnftEditionAddress(MINT);
  const playerToken = await findPnftTokenAddress(player.address, MINT);
  setFlat(svm, MINT, "pnft_mint.devnet");
  setFlat(svm, metadata, "pnft_metadata.devnet");
  setFlat(svm, edition, "pnft_master_edition.devnet");
  setFlat(svm, playerToken, "pnft_token_account.devnet", (data) =>
    data.set(getAddressEncoder().encode(player.address), 32),
  );
  setFlat(svm, await findTokenRecordAddress(MINT, playerToken), "pnft_token_record.devnet");
  setFlat(svm, address(flat(`rule_set.${cluster}`).pubkey), `rule_set.${cluster}`);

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
  const fund = await getFundPoolInstructionAsync({
    admin,
    adminToken,
    poolToken,
    usdcMint: USDC_MINT,
    amount: 300n * USDC,
  });
  await send(svm, admin, [fund]);

  // Our own lookup table: Collector Crypt's entries plus ours.
  const cc = bytes("cc_lookup_table.devnet");
  const entries: Address[] = [];
  for (let at = 56; at + 32 <= cc.length; at += 32)
    entries.push(getAddressDecoder().decode(cc.subarray(at, at + 32)));
  const addresses = await getPnftLookupTableAddresses({
    collectorCryptEntries: entries,
    usdcMint: USDC_MINT,
    rentVault: address("HypwMQDGznHy2h3mTwkTAViCnT11TxAFti1dpWeV4Vyk"),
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

  const ruleSet = decodePnftMetadata(bytes("pnft_metadata.devnet"))?.ruleSet ?? null;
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
    ruleSet,
  };
}

type World = Awaited<ReturnType<typeof pnftWorld>>;

async function depositAndDraw(w: World) {
  const { svm, player, attestor, ruleSet, lookupTables } = w;
  const a = await findPnftAddresses({ card: MINT, player: player.address });
  await send(svm, player, await getDepositPnftInstructions({ player, card: MINT, ruleSet }));
  const now = svm.getClock().unixTimestamp;
  const quote = await testQuote(w.quoteKeys, a.custody, MINT, 50n * USDC, now + 600n);
  const draw = await getDrawPnftInstructions({
    player,
    attestor,
    card: MINT,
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
  const bare = await sizeOf(svm, player, draw);
  const sized = await sizeOf(svm, player, draw, lookupTables);
  console.log(`pNFT Draw: ${bare} bytes without a lookup table, ${sized} with ours`);
  expect(sized).toBeLessThanOrEqual(1_232);
  const drawn = await send(svm, player, draw, lookupTables);
  console.log(`pNFT Draw: ${drawn.result.computeUnitsConsumed()} compute units`);
  expect(tokenBalance(svm, w.playerUsdc)).toBe(30n * USDC);
  const loan = decodeLoan(svm.getAccount(a.loan) as never).data;
  expect(loan.state).toBe(LoanState.Drawn);
  return { a, now, loan };
}

async function sizeOf(
  svm: LiteSVM,
  feePayer: Parameters<typeof buildSignedTransaction>[0]["feePayer"],
  instructions: Parameters<typeof buildSignedTransaction>[0]["instructions"],
  lookupTables?: Parameters<typeof buildSignedTransaction>[0]["lookupTables"],
) {
  return transactionSize(
    await buildSignedTransaction({
      feePayer,
      instructions,
      blockhash: { blockhash: svm.latestBlockhash(), lastValidBlockHeight: 0n },
      lookupTables,
      skipSizeCheck: true,
    }),
  );
}

describe("a pNFT Loan through the SDK, on the real Metaplex binaries", () => {
  it.each(["the Player", "a stranger"] as const)("deposits, draws and is settled by %s", async (settler) => {
    const w = await pnftWorld();
    const { svm, player, poolToken, lookupTables, ruleSet } = w;
    const { a, now, loan } = await depositAndDraw(w);
    expect(decodeLoan(svm.getAccount(a.loan) as never).data.standard).toBe(STANDARD_PNFT);
    expect(tokenBalance(svm, a.custodyToken)).toBe(1n);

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
    const settleQuote = await testQuote(w.quoteKeys, a.custody, MINT, 50n * USDC, settleTime + 600n, 4243n);
    const settle = await getSettlePnftInstructions({
      caller,
      payer: caller,
      player: player.address,
      card: MINT,
      ruleSet,
      ccPolicy: POLICY,
      rentDestination: w.rentDestination,
      usdcMint: USDC_MINT,
      expectedLoanNumber: 1n,
      playerDestination: w.playerUsdc,
      quote: settleQuote,
    });
    const bare = await sizeOf(svm, caller, settle);
    const sized = await sizeOf(svm, caller, settle, lookupTables);
    console.log(`pNFT Settle by ${settler}: ${bare} bytes without a lookup table, ${sized} with ours`);
    expect(sized).toBeLessThanOrEqual(1_232);
    const custodyTokenAccount = svm.getAccount(a.custodyToken);
    const custodyTokenRent = custodyTokenAccount.exists ? custodyTokenAccount.lamports : 0n;
    expect(custodyTokenRent).toBeGreaterThan(0n);
    const settled = await send(svm, caller, settle, lookupTables);
    console.log(
      `pNFT Settle by ${settler}: ${settled.result.computeUnitsConsumed()} compute units (cold destination accounts)`,
    );
    expect(svm.getAccount(a.loan).exists).toBe(false);
    expect(tokenBalance(svm, poolToken)).toBe(300n * USDC + 300_000n);
    expect(svm.getAccount(a.custodyToken).exists).toBe(false);
    const rent = svm.getAccount(w.rentDestination);
    expect(rent.exists && rent.lamports).toBe(custodyTokenRent);
    expect(
      tokenBalance(
        svm,
        await findPnftTokenAddress(address("Lowovruwau5pKnA7yhGj3JiE5moXTsn7mGG6dU53S2z"), MINT),
      ),
    ).toBe(1n);
  });

  it("forfeits to the Treasury after the grace period, a stranger calling", async () => {
    const w = await pnftWorld();
    const { svm, player, treasury, lookupTables, ruleSet } = w;
    const { a, loan } = await depositAndDraw(w);
    const caller = await generateKeyPairSigner();
    svm.airdrop(caller.address, lamports(1_000_000_000n));
    const clock = svm.getClock();
    clock.unixTimestamp = forfeitStart(loan.windowEnd, loan.drawnAt);
    svm.setClock(clock);
    const forfeit = await getForfeitPnftInstructions({
      caller,
      player: player.address,
      card: MINT,
      treasury: treasury.address,
      ruleSet,
      usdcMint: USDC_MINT,
      expectedLoanNumber: 1n,
    });
    console.log(`pNFT forfeiture: ${await sizeOf(svm, caller, forfeit, lookupTables)} bytes with ours`);
    const forfeited = await send(svm, caller, forfeit, lookupTables);
    console.log(`pNFT forfeiture: ${forfeited.result.computeUnitsConsumed()} compute units`);
    expect(svm.getAccount(a.loan).exists).toBe(false);
    expect(tokenBalance(svm, await findPnftTokenAddress(treasury.address, MINT))).toBe(1n);
    const [config] = await findConfigPda();
    const decoded = decodeConfig(svm.getAccount(config) as never).data;
    expect(decoded.outstandingPrincipal).toBe(0n);
    expect(decoded.forfeitedUnpaid).toBe(30n * USDC);
  });

  it("fits the packet with the longest memo the program accepts and a separate payer, and refuses a longer one before signing", async () => {
    const w = await pnftWorld();
    const { svm, player, lookupTables, ruleSet } = w;
    const { a, now } = await depositAndDraw(w);
    // The Player's own Settle with a sponsor paying: a stranger's Settle must be paid by the stranger.
    const caller = player;
    const payer = await generateKeyPairSigner();
    const instructionsFor = async (
      memoLength: number,
      expiresAt = now + 600n,
      signer: TransactionSigner = caller,
    ) =>
      getSettlePnftInstructions({
        caller: signer,
        payer,
        player: player.address,
        card: MINT,
        ruleSet,
        ccPolicy: POLICY,
        rentDestination: w.rentDestination,
        usdcMint: USDC_MINT,
        expectedLoanNumber: 1n,
        playerDestination: w.playerUsdc,
        quote: await testQuote(w.quoteKeys, a.custody, MINT, 50n * USDC, expiresAt, 4244n, memoLength),
      });
    const blockhash = { blockhash: svm.latestBlockhash(), lastValidBlockHeight: 0n };
    const longest = await instructionsFor(100);
    const size = await sizeOf(svm, caller, longest, lookupTables);
    console.log(`pNFT Settle with a 100-byte memo and a separate payer: ${size} bytes with ours`);
    expect(size).toBeLessThanOrEqual(1_232);
    await expect(
      buildSignedTransaction({ feePayer: caller, instructions: longest, blockhash, lookupTables }),
    ).resolves.toBeDefined();
    // The longest Settle lands too, with the Player calling and another wallet paying: its compute units are recorded.
    svm.airdrop(payer.address, lamports(2_000_000_000n));
    const landed = await send(svm, caller, await instructionsFor(100, now + 600n), lookupTables);
    console.log(
      `pNFT Settle with a 100-byte memo and a separate payer: ${landed.result.computeUnitsConsumed()} compute units`,
    );
    expect(svm.getAccount(a.loan).exists).toBe(false);
    // Without our lookup table the same Settle is over the packet limit: refused before any signature is requested.
    const signing = vi.fn((transactions: Parameters<typeof caller.signTransactions>[0]) =>
      caller.signTransactions(transactions),
    );
    const watched = { address: caller.address, signTransactions: signing } as TransactionSigner;
    const watchedSettle = await instructionsFor(100, now + 600n, watched);
    await expect(
      buildSignedTransaction({ feePayer: watched, instructions: watchedSettle, blockhash }),
    ).rejects.toThrow(/over the 1,232-byte limit/);
    expect(signing).not.toHaveBeenCalled();
    // The opt-out for tests that measure an oversize transaction on purpose still signs it.
    await expect(
      buildSignedTransaction({ feePayer: caller, instructions: longest, blockhash, skipSizeCheck: true }),
    ).resolves.toBeDefined();
  });

  it("a Card repointed to a rule set missing from the table makes the longest sponsored Settle too large, and extending the table fixes it", async () => {
    const w = await pnftWorld();
    const { svm, player, ruleSet, lookupTables } = w;
    const { a, now } = await depositAndDraw(w);
    const payer = await generateKeyPairSigner();
    const settle = async () =>
      getSettlePnftInstructions({
        caller: player,
        payer,
        player: player.address,
        card: MINT,
        ruleSet,
        ccPolicy: POLICY,
        rentDestination: w.rentDestination,
        usdcMint: USDC_MINT,
        expectedLoanNumber: 1n,
        playerDestination: w.playerUsdc,
        quote: await testQuote(w.quoteKeys, a.custody, MINT, 50n * USDC, now + 600n, 4246n, 100),
      });
    const blockhash = { blockhash: svm.latestBlockhash(), lastValidBlockHeight: 0n };
    const [table, entries] = Object.entries(lookupTables)[0] as [Address, Address[]];
    expect(entries).toContain(ruleSet);
    const missing = { [table]: entries.filter((entry) => entry !== ruleSet) };
    const error = await buildSignedTransaction({
      feePayer: player,
      instructions: await settle(),
      blockhash,
      lookupTables: missing,
    }).catch((e) => e);
    expect(error).toBeInstanceOf(TransactionTooLargeError);
    console.log(`pNFT Settle, 100-byte memo, sponsor, rule set missing from the table: ${error.size} bytes`);
    // The operator adds the rule set back (extends the table): the same Settle fits again.
    await expect(
      buildSignedTransaction({ feePayer: player, instructions: await settle(), blockhash, lookupTables }),
    ).resolves.toBeDefined();
  });

  it("refuses a Quote memo the program's pNFT Settle would refuse, before anything is signed", async () => {
    const w = await pnftWorld();
    const { player, ruleSet } = w;
    const { a, now } = await depositAndDraw(w);
    const caller = await generateKeyPairSigner();
    const quote = (memoLength: number) =>
      testQuote(w.quoteKeys, a.custody, MINT, 50n * USDC, now + 600n, 4245n, memoLength);
    const settle = async (memoLength: number) =>
      getSettlePnftInstructions({
        caller,
        payer: caller,
        player: player.address,
        card: MINT,
        ruleSet,
        ccPolicy: POLICY,
        rentDestination: w.rentDestination,
        usdcMint: USDC_MINT,
        expectedLoanNumber: 1n,
        quote: await quote(memoLength),
      });
    await expect(settle(100)).resolves.toBeDefined();
    await expect(settle(101)).rejects.toThrow(/101 bytes, over the 100-byte limit of a pNFT Settle/);
    await expect(settle(256)).rejects.toThrow(/over the 100-byte limit/);
    const draw = async (memoLength: number) =>
      getDrawPnftInstructions({
        player,
        attestor: w.attestor,
        card: MINT,
        ccPolicy: POLICY,
        usdcMint: USDC_MINT,
        playerToken: w.playerUsdc,
        expectedLoanNumber: 2n,
        termsVersion: TERMS_VERSION,
        maxFee: 300_000n,
        minDeadline: now + 68n * 3_600n,
        principal: 30n * USDC,
        quote: await quote(memoLength),
        windowEnd: now + 72n * 3_600n,
      });
    await expect(draw(100)).resolves.toBeDefined();
    await expect(draw(101)).rejects.toThrow(/over the 100-byte limit of a pNFT Settle/);
  });

  it("reclaims a Loan that was never drawn without a Config, another wallet paying", async () => {
    const w = await pnftWorld();
    const { svm, player, ruleSet } = w;
    const a = await findPnftAddresses({ card: MINT, player: player.address });
    await send(svm, player, await getDepositPnftInstructions({ player, card: MINT, ruleSet }));
    const payer = await generateKeyPairSigner();
    svm.airdrop(payer.address, lamports(1_000_000_000n));
    const reclaim = await getReclaimPnftInstructions({
      player,
      payer,
      card: MINT,
      ruleSet,
      expectedLoanNumber: 1n,
    });
    await send(svm, payer, reclaim);
    expect(tokenBalance(svm, a.playerToken)).toBe(1n);
    expect(svm.getAccount(a.loan).exists).toBe(false);
  });
});

describe("the lenient reader and a use method", () => {
  it("skips a Uses whose method is defined (0 to 2) and gives unknown above 2, even where the bytes after it would line up", () => {
    const base = bytes("pnft_metadata.devnet");
    const at = metadataOffsets(base);
    const withUses = (method: number) => {
      const d = new Uint8Array(base.length + 17);
      d.set(base.subarray(0, at.uses), 0);
      d[at.uses] = 1;
      d[at.uses + 1] = method;
      d.set(base.subarray(at.uses + 1), at.uses + 18);
      return d;
    };
    for (const method of [0, 1, 2]) {
      expect(decodeNamedRuleSet(withUses(method)), `method ${method}`).toEqual({
        kind: "some",
        key: FOUNDATION_RULE_SET_ADDRESS,
      });
    }
    expect(decodeNamedRuleSet(withUses(3)), "method 3").toEqual({ kind: "unknown" });
    expect(decodeNamedRuleSet(withUses(255)), "method 255").toEqual({ kind: "unknown" });
  });
});
