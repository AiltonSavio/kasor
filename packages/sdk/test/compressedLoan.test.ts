import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import {
  AccountRole,
  type Address,
  address,
  generateKeyPair,
  generateKeyPairSigner,
  getAddressDecoder,
  getAddressEncoder,
  getAddressFromPublicKey,
  getBase58Decoder,
  getBase64Encoder,
  type Instruction,
  type KeyPairSigner,
  lamports,
} from "@solana/kit";
import { FailedTransactionMetadata, type LiteSVM } from "litesvm";
import { describe, expect, it } from "vitest";
import {
  ACCOUNT_COMPRESSION_PROGRAM_ADDRESS,
  BUBBLEGUM_PROGRAM_ADDRESS,
  buildExit,
  buildSignedTransaction,
  COLLECTOR_CRYPT_CORE_COLLECTION,
  COLLECTOR_CRYPT_TREE,
  COLLECTOR_CRYPT_TREE_CONFIG,
  type CompressedCard,
  type DasCall,
  decodeConfig,
  decodeLoan,
  type Exit,
  type ExitChain,
  fetchCompressedCard,
  fetchLostCompressedCard,
  findConfigPda,
  findKasorPda,
  findPoolTokenAddress,
  findProgramDataAddress,
  forfeitStart,
  getCompressedLookupTableAddresses,
  getCreateLookupTableInstructions,
  getDepositCompressedInstructions,
  getDrawCompressedInstructions,
  getFundPoolInstructionAsync,
  getInitializeInstructionAsync,
  getReclaimCompressedInstructions,
  getSetTreasuryInstructionAsync,
  getSettleCompressedInstructions,
  LoanState,
  type LookupTables,
  NOOP_PROGRAM_ADDRESS,
  readCompressedCard,
  readLostCompressedCard,
  STANDARD_COMPRESSED,
  signExit,
  TERMS_VERSION,
  transactionSize,
  treeShapeOf,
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
const fixtures = here("../../../programs/kasor/tests/fixtures/");
const cnft = `${fixtures}cnft/`;

type FlatAccount = { pubkey: string; owner: string; lamports: number; data: string };
const flat = (name: string): FlatAccount => JSON.parse(readFileSync(`${cnft}${name}.json`, "utf8"));
const das = (name: string) => JSON.parse(readFileSync(`${cnft}${name}.json`, "utf8")).result;
const bytesOf = (a: FlatAccount) => new Uint8Array(getBase64Encoder().encode(a.data));

const SHAPE = { depth: 20, canopyDepth: 14 };
const CARD = address("3eoiZ9gED6v3BR9qczoZGRmk8t7TQdfbLeRysFJrmuHo");
/** A destination the devnet policy allow-lists, which Collector Crypt's test Quotes name. */
const DESTINATION = address("Lowovruwau5pKnA7yhGj3JiE5moXTsn7mGG6dU53S2z");
const TRANSFER_V2 = [0x77, 0x28, 0x06, 0xeb, 0xea, 0xdd, 0xf8, 0x31];
const TREE_HEADER = 56;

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

/** The tree's current root: the first 32 bytes of its change log's active entry. */
function rootOf(svm: LiteSVM): Uint8Array {
  const d = svm.getAccount(COLLECTOR_CRYPT_TREE);
  if (!d.exists) throw new Error("no tree");
  const view = new DataView(d.data.buffer, d.data.byteOffset);
  const active = Number(view.getBigUint64(TREE_HEADER + 8, true));
  const at = TREE_HEADER + 24 + active * (40 + 32 * SHAPE.depth);
  return d.data.slice(at, at + 32);
}

/** Leaf 161 as the DAS API read it at the dump, held by `owner` now, against the tree's current root. */
function cardNow(svm: LiteSVM, owner: Address): CompressedCard {
  const read = readCompressedCard(das("das_get_asset"), das("das_get_asset_proof"), SHAPE);
  if (!read) throw new Error("the fixture's DAS answers do not read");
  return { ...read, owner, delegate: owner, leaf: { ...read.leaf, root: rootOf(svm) } };
}

function place(svm: LiteSVM, a: FlatAccount, patch?: (data: Uint8Array) => void) {
  const data = bytesOf(a);
  patch?.(data);
  svm.setAccount({
    address: address(a.pubkey),
    data,
    executable: false,
    lamports: lamports(
      BigInt(Math.max(a.lamports, Number(svm.minimumBalanceForRentExemption(BigInt(data.length))))),
    ),
    programAddress: address(a.owner),
    space: BigInt(data.length),
  });
}

/** Bubblegum `TransferV2` of `card` by `authority` (its owner or Collector Crypt's permanent transfer delegate) to `to`. */
function transferV2(card: CompressedCard, payer: Address, authority: Address, to: Address): Instruction {
  const u64 = new Uint8Array(new BigUint64Array([BigInt(card.leaf.nonce)]).buffer);
  const u32 = new Uint8Array(new Uint32Array([Number(card.leaf.index)]).buffer);
  const l = card.leaf;
  const data = new Uint8Array([
    ...TRANSFER_V2,
    ...(l.root as Uint8Array),
    ...(l.dataHash as Uint8Array),
    ...(l.creatorHash as Uint8Array),
    1,
    ...(l.assetDataHash as Uint8Array),
    1,
    l.flags,
    ...u64,
    ...u32,
  ]);
  const meta = (a: Address, role: AccountRole) => ({ address: a, role });
  return {
    programAddress: BUBBLEGUM_PROGRAM_ADDRESS,
    data,
    accounts: [
      meta(COLLECTOR_CRYPT_TREE_CONFIG, AccountRole.WRITABLE),
      meta(payer, AccountRole.WRITABLE_SIGNER),
      meta(authority, payer === authority ? AccountRole.WRITABLE_SIGNER : AccountRole.READONLY_SIGNER),
      meta(card.owner, AccountRole.READONLY),
      meta(card.delegate, AccountRole.READONLY),
      meta(to, AccountRole.READONLY),
      meta(COLLECTOR_CRYPT_TREE, AccountRole.WRITABLE),
      meta(COLLECTOR_CRYPT_CORE_COLLECTION, AccountRole.READONLY),
      meta(NOOP_PROGRAM_ADDRESS, AccountRole.READONLY),
      meta(ACCOUNT_COMPRESSION_PROGRAM_ADDRESS, AccountRole.READONLY),
      meta(address("11111111111111111111111111111111"), AccountRole.READONLY),
      ...card.proof.map((n) => meta(n, AccountRole.READONLY)),
    ],
  };
}

async function compressedWorld() {
  const quoteKeys = await generateKeyPair();
  const quoteSigner = await getAddressFromPublicKey(quoteKeys.publicKey);
  const [admin, attestor, player, treasury, delegate] = await Promise.all(
    Array.from({ length: 5 }, () => generateKeyPairSigner()),
  );
  const svm = await newSvm(admin.address, quoteSigner);
  svm.addProgramFromFile(BUBBLEGUM_PROGRAM_ADDRESS, `${cnft}mpl_bubblegum.so`);
  svm.addProgramFromFile(ACCOUNT_COMPRESSION_PROGRAM_ADDRESS, `${cnft}mpl_account_compression.so`);
  svm.addProgramFromFile(NOOP_PROGRAM_ADDRESS, `${cnft}mpl_noop.so`);
  place(svm, flat("tree"));
  place(svm, flat("tree_config"));
  // The collection's update authority, its permanent transfer delegate, becomes a test key that hands the leaf over.
  place(svm, flat("collection"), (d) => d.set(getAddressEncoder().encode(delegate.address), 1));
  for (const who of [admin, player, treasury, delegate]) svm.airdrop(who.address, lamports(10_000_000_000n));

  const dumped = readCompressedCard(das("das_get_asset"), das("das_get_asset_proof"), SHAPE);
  if (!dumped) throw new Error("the fixture's DAS answers do not read");
  await send(svm, delegate, [
    transferV2(
      { ...dumped, leaf: { ...dumped.leaf, root: rootOf(svm) } },
      delegate.address,
      delegate.address,
      player.address,
    ),
  ]);

  const adminToken = await usdcAccountOf(admin.address);
  setTokenAccount(svm, adminToken, admin.address, 500n * USDC);
  const playerUsdc = await usdcAccountOf(player.address);
  setTokenAccount(svm, playerUsdc, player.address, 0n);
  const poolToken = await findPoolTokenAddress(USDC_MINT);
  await send(svm, admin, [
    await getInitializeInstructionAsync({
      admin,
      programData: await findProgramDataAddress(),
      usdcMint: USDC_MINT,
      poolToken,
      ccProgram: CC_PROGRAM,
      ccPolicy: POLICY,
      attestor: attestor.address,
      limits: LIMITS,
    }),
    await getSetTreasuryInstructionAsync({ admin, treasury }),
  ]);
  await send(svm, admin, [
    await getFundPoolInstructionAsync({
      admin,
      adminToken,
      poolToken,
      usdcMint: USDC_MINT,
      amount: 300n * USDC,
    }),
  ]);

  const cc = bytesOf(JSON.parse(readFileSync(`${fixtures}pnft/cc_lookup_table.devnet.json`, "utf8")));
  const entries: Address[] = [];
  for (let at = 56; at + 32 <= cc.length; at += 32)
    entries.push(getAddressDecoder().decode(cc.subarray(at, at + 32)));
  const addresses = await getCompressedLookupTableAddresses({
    collectorCryptEntries: entries,
    usdcMint: USDC_MINT,
    rentVault: address(JSON.parse(readFileSync(`${fixtures}accounts/rent_vault.json`, "utf8")).pubkey),
    destinations: [DESTINATION],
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
  const lookupTables: LookupTables = { [created.lookupTable]: addresses };
  const [custody] = await findKasorPda("custody", CARD);
  const [loan] = await findKasorPda("loan", CARD);
  return {
    svm,
    admin,
    attestor,
    player,
    treasury,
    quoteKeys,
    playerUsdc,
    poolToken,
    lookupTables,
    custody,
    loan,
    delegate,
  };
}

type World = Awaited<ReturnType<typeof compressedWorld>>;

async function sizeOf(w: World, feePayer: KeyPairSigner, instructions: Instruction[], tables?: LookupTables) {
  return transactionSize(
    await buildSignedTransaction({
      feePayer,
      instructions,
      blockhash: { blockhash: w.svm.latestBlockhash(), lastValidBlockHeight: 0n },
      lookupTables: tables,
      skipSizeCheck: true,
    }),
  );
}

async function deposit(w: World) {
  const deposited = await send(
    w.svm,
    w.player,
    await getDepositCompressedInstructions({ player: w.player, card: cardNow(w.svm, w.player.address) }),
  );
  console.log(`compressed Deposit: ${deposited.result.computeUnitsConsumed()} compute units`);
}

async function depositAndDraw(w: World, memoLength?: number) {
  await deposit(w);
  const now = w.svm.getClock().unixTimestamp;
  const quote = await testQuote(w.quoteKeys, w.custody, CARD, 50n * USDC, now + 600n, 4242n, memoLength);
  const drawWith = (q: typeof quote) =>
    getDrawCompressedInstructions({
      player: w.player,
      attestor: w.attestor,
      card: cardNow(w.svm, w.custody),
      ccPolicy: POLICY,
      usdcMint: USDC_MINT,
      playerToken: w.playerUsdc,
      expectedLoanNumber: 1n,
      termsVersion: TERMS_VERSION,
      maxFee: 300_000n,
      minDeadline: now + 68n * 3_600n,
      principal: 30n * USDC,
      quote: q,
      windowEnd: now + 72n * 3_600n,
    });
  const draw = await drawWith(quote);
  const size = await sizeOf(w, w.player, draw, w.lookupTables);
  console.log(`compressed Draw, ${quote.memo.length}-byte memo: ${size} bytes with our table`);
  expect(size).toBeLessThanOrEqual(1_232);
  if (memoLength === undefined) {
    // A Quote naming a destination our table does not hold costs 31 bytes more: it still fits with Collector Crypt's
    // real memo, 47 to 53 bytes.
    const real = await testQuote(w.quoteKeys, w.custody, CARD, 50n * USDC, now + 600n, 4242n, 53);
    const [table, entries] = Object.entries(w.lookupTables)[0];
    const without = { [table]: entries.filter((a) => a !== DESTINATION) } as LookupTables;
    const elsewhere = await sizeOf(w, w.player, await drawWith(real), without);
    console.log(`compressed Draw, 53-byte memo, destination outside our table: ${elsewhere} bytes`);
    expect(elsewhere).toBeLessThanOrEqual(1_232);
  }
  const drawn = await send(w.svm, w.player, draw, w.lookupTables);
  console.log(`compressed Draw: ${drawn.result.computeUnitsConsumed()} compute units`);
  const loan = decodeLoan(w.svm.getAccount(w.loan) as never).data;
  expect(loan.state).toBe(LoanState.Drawn);
  expect(loan.standard).toBe(STANDARD_COMPRESSED);
  expect(tokenBalance(w.svm, w.playerUsdc)).toBe(30n * USDC);
  return { now, loan };
}

/** The Exit builder's view of LiteSVM, the DAS API answering with the leaf as `holder` holds it now. */
function chainOf(w: World, holder: () => Address): ExitChain {
  return {
    async getAccount(at) {
      const a = w.svm.getAccount(at);
      return a.exists ? { owner: a.programAddress, data: a.data } : null;
    },
    async getLatestBlockhash() {
      return { blockhash: w.svm.latestBlockhash() as never, lastValidBlockHeight: 0n };
    },
    async simulateTransaction() {
      throw new Error("a compressed Exit simulates nothing");
    },
    async lookupTableFor(standard) {
      return standard === "compressed" ? w.lookupTables : null;
    },
    async compressedCard(card) {
      return card === CARD ? cardNow(w.svm, holder()) : null;
    },
  };
}

async function sendExit(w: World, chain: ExitChain, exit: Exit, signer: KeyPairSigner) {
  const built = await buildExit(chain, exit);
  if (!built.ok) throw new Error(`${built.reason}: ${built.detail}`);
  const size = transactionSize(built.transaction);
  const signed = await signExit(built, [signer]);
  const result = w.svm.sendTransaction(signed as never);
  w.svm.expireBlockhash();
  if (result instanceof FailedTransactionMetadata)
    throw new Error(`${result.err()}\n${result.meta().logs().join("\n")}`);
  return { size, units: result.computeUnitsConsumed(), notes: built.notes };
}

describe("a compressed Card read from the DAS API", () => {
  const asset = das("das_get_asset");
  const proof = das("das_get_asset_proof");
  const call =
    (a: unknown, p: unknown): DasCall =>
    async (method) =>
      method === "getAsset" ? a : p;
  const treeShape = async () => treeShapeOf(bytesOf(flat("tree")));

  it("is the Card asked for, Bubblegum's address of its tree and nonce", async () => {
    const card = await fetchCompressedCard({ card: CARD, das: call(asset, proof), treeShape });
    expect(card).toMatchObject({ card: CARD, tree: COLLECTOR_CRYPT_TREE, leaf: { nonce: 161n } });
    expect(card?.proof).toHaveLength(6);
  });

  it("is not read when the answers name another Card, or carry no leaf hash to tie them together", async () => {
    const other = address("Lowovruwau5pKnA7yhGj3JiE5moXTsn7mGG6dU53S2z");
    expect(await fetchCompressedCard({ card: other, das: call(asset, proof), treeShape })).toBeUndefined();
    const { asset_hash: _, ...compression } = asset.compression;
    const { leaf: __, ...unbound } = proof;
    expect(readCompressedCard({ ...asset, compression }, unbound, SHAPE)).toBeUndefined();
    expect(readCompressedCard(asset, unbound, SHAPE)).toBeUndefined();
    const wrongNonce = { ...asset, compression: { ...asset.compression, leaf_id: 162 } };
    expect(
      await fetchCompressedCard({ card: CARD, das: call(wrongNonce, proof), treeShape }),
    ).toBeUndefined();
  });

  it("is not read when the leaf is not at its nonce's index", () => {
    const elsewhere = { ...proof, node_index: proof.node_index + 1 };
    expect(readCompressedCard(asset, elsewhere, SHAPE)).toBeUndefined();
  });

  it("is a throw when the DAS API cannot be asked", async () => {
    const down: DasCall = async () => {
      throw new Error("503");
    };
    await expect(fetchCompressedCard({ card: CARD, das: down, treeShape })).rejects.toThrow("503");
  });
});

describe("a lost compressed Card read from the DAS API", () => {
  const asset = das("das_get_asset");
  const proof = das("das_get_asset_proof");
  const owner = address(asset.ownership.owner);
  const custody = DESTINATION;
  const burnt = { ...asset, burnt: true };
  const emptyLeaf = { ...proof, leaf: "11111111111111111111111111111111" };

  it("is the leaf as the tree holds it when someone other than the Custody owns it", () => {
    expect(readLostCompressedCard(asset, proof, SHAPE, custody)).toMatchObject({
      card: CARD,
      tree: COLLECTOR_CRYPT_TREE,
      nonce: 161n,
      leafNow: { __kind: "Leaf", owner, delegate: owner, flags: 0 },
    });
  });

  it("is not lost while the Custody owns it and can move it, frozen or not, and lost once it is non-transferable", () => {
    expect(readLostCompressedCard(asset, proof, SHAPE, owner)).toBe("not-lost");
    const frozen = { ...asset, compression: { ...asset.compression, flags: 2 } };
    expect(readLostCompressedCard(frozen, proof, SHAPE, owner)).toBe("not-lost");
    const stuck = { ...asset, compression: { ...asset.compression, flags: 4 } };
    expect(readLostCompressedCard(stuck, proof, SHAPE, owner)).toMatchObject({
      leafNow: { __kind: "Leaf", owner },
    });
  });

  it("is burned when the asset is burnt and its proof is of an empty leaf", async () => {
    const lost = readLostCompressedCard(burnt, emptyLeaf, SHAPE, custody);
    expect(lost).toMatchObject({ card: CARD, nonce: 161n, leafNow: { __kind: "Burned" } });
    expect(lost === "not-lost" ? [] : lost?.proof).toHaveLength(6);
    const call: DasCall = async (method) => (method === "getAsset" ? burnt : emptyLeaf);
    const treeShape = async () => SHAPE;
    expect(await fetchLostCompressedCard({ card: CARD, custody, das: call, treeShape })).toMatchObject({
      leafNow: { __kind: "Burned" },
    });
    const other = address("8QLm4qMQzG9AnCVTMsyB7Mo3ixNfvYZ2Cmv3DRcryjfy");
    expect(await fetchLostCompressedCard({ card: other, custody, das: call, treeShape })).toBeUndefined();
  });

  it("is not read, not even as not lost, when the answers are for another Card", async () => {
    const other = address("8QLm4qMQzG9AnCVTMsyB7Mo3ixNfvYZ2Cmv3DRcryjfy");
    const call: DasCall = async (method) => (method === "getAsset" ? asset : proof);
    const treeShape = async () => SHAPE;
    expect(
      await fetchLostCompressedCard({ card: other, custody: owner, das: call, treeShape }),
    ).toBeUndefined();
  });

  it("is not read when the answers are not of one moment or the leaf is not at its nonce's index", () => {
    expect(readLostCompressedCard(burnt, proof, SHAPE, custody)).toBeUndefined();
    expect(readLostCompressedCard(asset, emptyLeaf, SHAPE, custody)).toBeUndefined();
    const elsewhere = { ...proof, node_index: proof.node_index + 1 };
    expect(readLostCompressedCard(asset, elsewhere, SHAPE, custody)).toBeUndefined();
    const { collection_hash: _, ...compression } = asset.compression;
    expect(readLostCompressedCard({ ...asset, compression }, proof, SHAPE, custody)).toBeUndefined();
  });
});

describe("a compressed Loan through the SDK, on devnet's Bubblegum, tree and cc_buyback", () => {
  it("deposits, draws with a 100-byte memo and is settled by the Player through the Exit builder, in one packet each", async () => {
    const w = await compressedWorld();
    await depositAndDraw(w, 100);
    const now = w.svm.getClock().unixTimestamp;
    const quote = await testQuote(w.quoteKeys, w.custody, CARD, 50n * USDC, now + 600n, 4243n, 100);
    const settled = await sendExit(
      w,
      chainOf(w, () => w.custody),
      { kind: "settle", card: CARD, loanNumber: 1n, by: w.player.address, quote },
      w.player,
    );
    console.log(
      `compressed Settle by the Player, 100-byte memo: ${settled.size} bytes, ${settled.units} compute units`,
    );
    expect(settled.size).toBeLessThanOrEqual(1_232);
    expect(settled.notes).toMatchObject({ standard: "compressed", lookupTable: { state: "used" } });
    expect(w.svm.getAccount(w.loan).exists).toBe(false);
    expect(tokenBalance(w.svm, w.poolToken)).toBe(300n * USDC + 300_000n);
    expect(tokenBalance(w.svm, w.playerUsdc)).toBe(30n * USDC + 50n * USDC - 30_300_000n);
  });

  it("is settled by a stranger after the Deadline into the Claim account, with a 100-byte memo", async () => {
    const w = await compressedWorld();
    const { loan } = await depositAndDraw(w);
    const bot = await generateKeyPairSigner();
    w.svm.airdrop(bot.address, lamports(1_000_000_000n));
    const clock = w.svm.getClock();
    clock.unixTimestamp = loan.deadline;
    w.svm.setClock(clock);
    const quote = await testQuote(w.quoteKeys, w.custody, CARD, 50n * USDC, loan.deadline + 600n, 4244n, 100);
    const settled = await sendExit(
      w,
      chainOf(w, () => w.custody),
      { kind: "settle", card: CARD, loanNumber: 1n, by: bot.address, quote },
      bot,
    );
    console.log(
      `compressed Settle by a stranger, 100-byte memo: ${settled.size} bytes, ${settled.units} compute units`,
    );
    expect(settled.size).toBeLessThanOrEqual(1_232);
    expect(w.svm.getAccount(w.loan).exists).toBe(false);
  });

  it("refuses a memo over 100 bytes before signing", async () => {
    const w = await compressedWorld();
    await deposit(w);
    const now = w.svm.getClock().unixTimestamp;
    const quote = await testQuote(w.quoteKeys, w.custody, CARD, 50n * USDC, now + 600n, 4245n, 101);
    await expect(
      getSettleCompressedInstructions({
        caller: w.player,
        player: w.player.address,
        card: cardNow(w.svm, w.custody),
        ccPolicy: POLICY,
        usdcMint: USDC_MINT,
        expectedLoanNumber: 1n,
        playerDestination: w.playerUsdc,
        quote,
      }),
    ).rejects.toThrow(/over the 100-byte limit/);
  });

  it("reclaims a Loan that was never drawn, another wallet paying, and a drawn one through the Exit builder", async () => {
    const w = await compressedWorld();
    await deposit(w);
    const payer = await generateKeyPairSigner();
    w.svm.airdrop(payer.address, lamports(1_000_000_000n));
    await send(w.svm, payer, [
      ...(await getReclaimCompressedInstructions({
        player: w.player,
        payer,
        card: cardNow(w.svm, w.custody),
        expectedLoanNumber: 1n,
      })),
    ]);
    expect(w.svm.getAccount(w.loan).exists).toBe(false);

    const again = await compressedWorld();
    await depositAndDraw(again);
    setTokenAccount(again.svm, again.playerUsdc, again.player.address, 40n * USDC);
    const reclaimed = await sendExit(
      again,
      chainOf(again, () => again.custody),
      { kind: "reclaim", card: CARD, loanNumber: 1n, by: again.player.address },
      again.player,
    );
    console.log(
      `compressed Reclaim of a drawn Loan: ${reclaimed.size} bytes, ${reclaimed.units} compute units`,
    );
    expect(again.svm.getAccount(again.loan).exists).toBe(false);
    expect(tokenBalance(again.svm, again.poolToken)).toBe(300n * USDC + 300_000n);
  });

  it("forfeits to the Treasury after the grace period, a stranger calling", async () => {
    const w = await compressedWorld();
    const { loan } = await depositAndDraw(w);
    const caller = await generateKeyPairSigner();
    w.svm.airdrop(caller.address, lamports(1_000_000_000n));
    const clock = w.svm.getClock();
    clock.unixTimestamp = forfeitStart(loan.windowEnd, loan.drawnAt);
    w.svm.setClock(clock);
    const forfeited = await sendExit(
      w,
      chainOf(w, () => w.custody),
      { kind: "forfeit", card: CARD, loanNumber: 1n, by: caller.address },
      caller,
    );
    console.log(`compressed forfeiture: ${forfeited.size} bytes, ${forfeited.units} compute units`);
    expect(w.svm.getAccount(w.loan).exists).toBe(false);
    const [config] = await findConfigPda();
    expect(decodeConfig(w.svm.getAccount(config) as never).data.forfeitedUnpaid).toBe(30n * USDC);
  });

  /** Collector Crypt's delegate moves the Card out of the Custody; the DAS API then answers with its new owner. */
  async function moveAway(w: World): Promise<ExitChain> {
    const elsewhere = address("8QLm4qMQzG9AnCVTMsyB7Mo3ixNfvYZ2Cmv3DRcryjfy");
    await send(w.svm, w.delegate, [
      transferV2(cardNow(w.svm, w.custody), w.delegate.address, w.delegate.address, elsewhere),
    ]);
    const asset = das("das_get_asset");
    const proof = das("das_get_asset_proof");
    const answers: DasCall = async (method) =>
      method === "getAsset"
        ? { ...asset, ownership: { ...asset.ownership, owner: elsewhere, delegate: null } }
        : { ...proof, root: getBase58Decoder().decode(rootOf(w.svm)) };
    return {
      ...chainOf(w, () => elsewhere),
      lostCompressedCard: async (card, custody) =>
        (await fetchLostCompressedCard({ card, custody, das: answers, treeShape: async () => SHAPE })) ??
        null,
    };
  }

  it("closes the Loan of a Card Collector Crypt moved away through the Exit builder, once a Forfeit would open", async () => {
    const w = await compressedWorld();
    const { loan } = await depositAndDraw(w);
    const chain = await moveAway(w);
    const caller = await generateKeyPairSigner();
    w.svm.airdrop(caller.address, lamports(1_000_000_000n));
    const exit: Exit = { kind: "forfeit", card: CARD, loanNumber: 1n, by: caller.address };
    const { lostCompressedCard: _, ...withoutReader } = chain;
    expect(await buildExit(withoutReader, exit)).toMatchObject({ ok: false, reason: "card-unreadable" });

    const clock = w.svm.getClock();
    clock.unixTimestamp = forfeitStart(loan.windowEnd, loan.drawnAt);
    w.svm.setClock(clock);
    const closed = await sendExit(w, chain, exit, caller);
    console.log(`compressed lost-Card forfeiture: ${closed.size} bytes, ${closed.units} compute units`);
    expect(closed.size).toBeLessThanOrEqual(1_232);
    expect(closed.notes).toMatchObject({ standard: "compressed" });
    expect(w.svm.getAccount(w.loan).exists).toBe(false);
    const [config] = await findConfigPda();
    expect(decodeConfig(w.svm.getAccount(config) as never).data.forfeitedUnpaid).toBe(30n * USDC);
    expect(tokenBalance(w.svm, w.playerUsdc)).toBe(30n * USDC);
  });

  it("closes a Loan never drawn at once when its Card is lost, and refuses a Forfeit of one that is not", async () => {
    const w = await compressedWorld();
    await deposit(w);
    const caller = await generateKeyPairSigner();
    w.svm.airdrop(caller.address, lamports(1_000_000_000n));
    const exit: Exit = { kind: "forfeit", card: CARD, loanNumber: 1n, by: caller.address };
    const held: ExitChain = { ...chainOf(w, () => w.custody), lostCompressedCard: async () => "not-lost" };
    expect(await buildExit(held, exit)).toMatchObject({ ok: false, reason: "loan-changed" });
    await sendExit(w, await moveAway(w), exit, caller);
    expect(w.svm.getAccount(w.loan).exists).toBe(false);
  });

  it("builds only the close of a Lost compressed Card when asked for it, refused once the Card is back or unreadable", async () => {
    const w = await compressedWorld();
    const { loan } = await depositAndDraw(w);
    const clock = w.svm.getClock();
    clock.unixTimestamp = forfeitStart(loan.windowEnd, loan.drawnAt);
    w.svm.setClock(clock);
    const caller = await generateKeyPairSigner();
    const back: ExitChain = { ...chainOf(w, () => w.custody), lostCompressedCard: async () => "not-lost" };
    const forfeit: Exit = { kind: "forfeit", card: CARD, loanNumber: 1n, by: caller.address };
    expect(await buildExit(back, forfeit)).toMatchObject({ ok: true });
    expect(await buildExit(back, { ...forfeit, lostCardOnly: true })).toMatchObject({
      ok: false,
      reason: "card-not-lost",
    });
    const unanswered: ExitChain = { ...chainOf(w, () => w.custody), lostCompressedCard: async () => null };
    expect(await buildExit(unanswered, { ...forfeit, lostCardOnly: true })).toMatchObject({
      ok: false,
      reason: "card-unreadable",
      standard: "compressed",
    });
  });

  it("says why an Exit cannot be built: no reader, the Custody no longer holds the leaf, or the indexer is down", async () => {
    const w = await compressedWorld();
    await depositAndDraw(w);
    const exit: Exit = { kind: "reclaim", card: CARD, loanNumber: 1n, by: w.player.address };
    const { compressedCard: _, ...noReader } = chainOf(w, () => w.custody);
    expect(await buildExit(noReader, exit)).toMatchObject({ ok: false, reason: "unsupported-standard" });
    expect(
      await buildExit(
        chainOf(w, () => w.player.address),
        exit,
      ),
    ).toMatchObject({
      ok: false,
      reason: "card-unreadable",
      detail: expect.stringContaining("no longer holds"),
    });
    const frozen: ExitChain = {
      ...chainOf(w, () => w.custody),
      async compressedCard() {
        return { ...cardNow(w.svm, w.custody), locked: true };
      },
    };
    expect(await buildExit(frozen, exit)).toMatchObject({ ok: false, reason: "cannot-be-moved" });
    const down: ExitChain = {
      ...chainOf(w, () => w.custody),
      async compressedCard() {
        throw new Error("DAS 503");
      },
    };
    expect(await buildExit(down, exit)).toMatchObject({
      ok: false,
      reason: "could-not-check",
      reading: "card",
    });
  });
});
