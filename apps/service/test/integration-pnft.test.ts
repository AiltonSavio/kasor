// The service against the real program with a programmable NFT, on the real Token Metadata, Auth Rules and `cc_buyback`
// binaries in LiteSVM: the Attestor's Draw is accepted by `draw_pnft`, the Bot's Settle at the Deadline goes through all
// three programs, the Bot's forfeiture moves the pNFT to the Treasury, and a rule set at a revision nobody reviewed is
// refused before anything is signed. Needs `target/deploy/card_margin.so` (built on the VPS); skipped without it.
// `PNFT_CLUSTER=mainnet` runs the same with the mainnet binaries and rule set (revision 8).
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import {
  AUTH_RULES_PROGRAM_ADDRESS,
  buildSignedTransaction,
  decodeConfig,
  decodeLoan,
  FOUNDATION_RULE_SET_ADDRESS,
  findCardMarginPda,
  findConfigPda,
  findPnftAddresses,
  findPnftEditionAddress,
  findPnftMetadataAddress,
  findPnftTokenAddress,
  findPoolTokenAddress,
  findProgramDataAddress,
  findTokenRecordAddress,
  forfeitStart,
  getDepositPnftInstructions,
  getFundPoolInstructionAsync,
  getInitializeInstructionAsync,
  getSetTreasuryInstructionAsync,
  LoanState,
  STANDARD_PNFT,
  TOKEN_METADATA_PROGRAM_ADDRESS,
  transactionSize,
} from "@card-margin/sdk";
import {
  type Address,
  address,
  generateKeyPair,
  generateKeyPairSigner,
  getAddressEncoder,
  getAddressFromPublicKey,
  getBase64Encoder,
  getTransactionDecoder,
  lamports,
  partiallySignTransaction,
  type TransactionSigner,
} from "@solana/kit";
import { decodeAddressLookupTable } from "@solana-program/address-lookup-table";
import { FailedTransactionMetadata, type LiteSVM } from "litesvm";
import { describe, expect, it } from "vitest";
import { attestDraw } from "../src/attestor";
import { SettleBot } from "../src/bot";
import type { BotChain, SendResult } from "../src/chain";
import { PACKET_LIMIT, TRANSACTION_TOO_LARGE } from "../src/chain";
import { recordingLogger } from "../src/log";
import { createFrozenPnftLookupTable, type TableCluster } from "../src/pnft-table";
import { memorySettleState } from "../src/settle-state";
import { collectorCryptTableEntries } from "./pnft-fixtures";
import { CC_PROGRAM, OPEN_GATES, POLICY, USDC, USDC_MINT } from "./support";

const sdkTest = (name: string) =>
  fileURLToPath(new URL(`../../../packages/sdk/test/${name}`, import.meta.url));
const pnftFixtures = fileURLToPath(
  new URL("../../../programs/card_margin/tests/fixtures/pnft/", import.meta.url),
);
const program = fileURLToPath(new URL("../../../target/deploy/card_margin.so", import.meta.url));
const maybe = existsSync(program) ? describe : describe.skip;
const cluster = process.env.PNFT_CLUSTER ?? "devnet";
/** The latest revision of the Foundation rule set on each cluster at the time of review. */
const REVIEWED = cluster === "mainnet" ? 8 : 2;

interface Flat {
  pubkey: string;
  owner: string;
  lamports: number;
  data: string;
}
const flat = (file: string): Flat => JSON.parse(readFileSync(`${pnftFixtures}${file}.json`, "utf8"));
const MINT = address(flat("pnft_mint.devnet").pubkey);

function setFlat(svm: LiteSVM, key: Address, file: string, patch?: (data: Uint8Array) => void) {
  const account = flat(file);
  const data = new Uint8Array(getBase64Encoder().encode(account.data));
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

/** The Chain and BotChain over a LiteSVM, sending the way the real one does and measuring first. */
function svmChain(
  svm: LiteSVM,
  lookupTables: Record<Address, Address[]>,
  sends: { size: number }[],
): BotChain {
  return {
    async getConfig() {
      const [config] = await findConfigPda();
      return decodeConfig(svm.getAccount(config) as never).data;
    },
    async getLoan(a) {
      const account = svm.getAccount(a);
      return account.exists ? decodeLoan(account).data : null;
    },
    async getAccount(a) {
      const account = svm.getAccount(a);
      return account.exists
        ? { address: a, owner: account.programAddress, data: new Uint8Array(account.data) }
        : null;
    },
    async getLatestBlockhash() {
      return { blockhash: svm.latestBlockhash(), lastValidBlockHeight: 0n };
    },
    async listDrawnLoans() {
      const [loan] = await findCardMarginPda("loan", MINT);
      const account = svm.getAccount(loan);
      if (!account.exists) return [];
      const decoded = decodeLoan(account).data;
      return decoded.state === LoanState.Drawn ? [{ address: loan, loan: decoded }] : [];
    },
    async exitOf() {
      return null;
    },
    async findAttestedDraw() {
      return false;
    },
    async signatureStatus() {
      return "unknown";
    },
    async getBalance(a) {
      return svm.getBalance(a) ?? 0n;
    },
    async simulate({ feePayer, instructions }) {
      const transaction = await buildSignedTransaction({
        feePayer,
        instructions,
        blockhash: { blockhash: svm.latestBlockhash(), lastValidBlockHeight: 0n },
        lookupTables,
      });
      const result = svm.simulateTransaction(transaction);
      return result instanceof FailedTransactionMetadata
        ? { ok: false, error: `${result.err()}` }
        : { ok: true };
    },
    async send({ feePayer, instructions }): Promise<SendResult> {
      const transaction = await buildSignedTransaction({
        feePayer,
        instructions,
        blockhash: { blockhash: svm.latestBlockhash(), lastValidBlockHeight: 0n },
        lookupTables,
      });
      const size = transactionSize(transaction);
      sends.push({ size });
      if (size > PACKET_LIMIT) {
        return { ok: false, error: `${size} bytes`, programError: TRANSACTION_TOO_LARGE };
      }
      const result = svm.sendTransaction(transaction);
      svm.expireBlockhash();
      if (result instanceof FailedTransactionMetadata) {
        return { ok: false, error: `${result.err()}\n${result.meta().logs().join("\n")}` };
      }
      return { ok: true, signature: "litesvm" };
    },
  };
}

/** The cluster the table script talks to, backed by a LiteSVM. */
function svmCluster(svm: LiteSVM, authority: TransactionSigner): TableCluster {
  return {
    recentSlot: async () => svm.getSlotHashes()[0].slot,
    async send(instructions) {
      const transaction = await buildSignedTransaction({
        feePayer: authority,
        instructions,
        blockhash: { blockhash: svm.latestBlockhash(), lastValidBlockHeight: 0n },
      });
      const result = svm.sendTransaction(transaction);
      svm.expireBlockhash();
      if (result instanceof FailedTransactionMetadata)
        throw new Error(`${result.err()}\n${result.meta().logs().join("\n")}`);
    },
    waitPast: async (slot) => svm.warpToSlot(slot + 2n),
    async read(table) {
      const account = svm.getAccount(table);
      if (!account.exists) return null;
      const { data } = decodeAddressLookupTable(account as never);
      return {
        addresses: [...data.addresses],
        authority: data.authority.__option === "Some" ? data.authority.value : null,
        deactivationSlot: data.deactivationSlot,
      };
    },
  };
}

async function world() {
  const { newSvm, send, setTokenAccount, usdcAccountOf } = await import(sdkTest("litesvm.ts"));
  const { testQuote } = await import(sdkTest("quote.ts"));
  const quoteKeys = await generateKeyPair();
  const [admin, attestor, player, bot, treasury] = await Promise.all(
    [1, 2, 3, 4, 5].map(() => generateKeyPairSigner()),
  );
  if (!admin || !attestor || !player || !bot || !treasury) throw new Error("keys");
  const svm: LiteSVM = await newSvm(admin.address, await getAddressFromPublicKey(quoteKeys.publicKey));
  svm.addProgramFromFile(TOKEN_METADATA_PROGRAM_ADDRESS, `${pnftFixtures}mpl_token_metadata.${cluster}.so`);
  svm.addProgramFromFile(AUTH_RULES_PROGRAM_ADDRESS, `${pnftFixtures}mpl_token_auth_rules.${cluster}.so`);
  for (const who of [admin, player, bot, treasury]) svm.airdrop(who.address, lamports(10_000_000_000n));
  // the policy keeps three different keys at 72 (the quote signer), 104 and 1676 (the rent destination)
  const rentDestination = (await generateKeyPairSigner()).address;
  const policy = svm.getAccount(POLICY);
  if (!policy.exists) throw new Error("no policy");
  const policyData = new Uint8Array(policy.data);
  policyData.set(getAddressEncoder().encode((await generateKeyPairSigner()).address), 104);
  policyData.set(getAddressEncoder().encode(rentDestination), 1_676);
  svm.setAccount({ ...policy, data: policyData });

  const playerToken = await findPnftTokenAddress(player.address, MINT);
  setFlat(svm, MINT, "pnft_mint.devnet");
  setFlat(svm, await findPnftMetadataAddress(MINT), "pnft_metadata.devnet");
  setFlat(svm, await findPnftEditionAddress(MINT), "pnft_master_edition.devnet");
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

  // our own lookup table, made and frozen by the code the script runs
  const { table, addresses } = await createFrozenPnftLookupTable({
    cluster: svmCluster(svm, admin),
    authority: admin,
    collectorCryptEntries: collectorCryptTableEntries(),
    usdcMint: USDC_MINT,
    rentVault: address("HypwMQDGznHy2h3mTwkTAViCnT11TxAFti1dpWeV4Vyk"),
  });
  const lookupTables = { [table]: addresses } as Record<Address, Address[]>;

  await send(
    svm,
    player,
    await getDepositPnftInstructions({ player, card: MINT, ruleSet: FOUNDATION_RULE_SET_ADDRESS }),
  );
  const a = await findPnftAddresses({ card: MINT, player: player.address });
  const clock = () => svm.getClock().unixTimestamp;
  const quote = async (price: bigint, expiresAt: bigint, id = 7001n) => ({
    ...(await testQuote(quoteKeys, a.custody, MINT, price, expiresAt, id)),
    standard: "pnft",
  });
  return {
    svm,
    admin,
    attestor,
    player,
    bot,
    treasury,
    quoteKeys,
    playerUsdc,
    poolToken,
    rentDestination,
    lookupTables,
    a,
    clock,
    quote,
    setClock: (to: bigint) => {
      const c = svm.getClock();
      c.unixTimestamp = to;
      svm.setClock(c);
    },
  };
}

type World = Awaited<ReturnType<typeof world>>;

/** A Draw of 30 USDC against a 50 USDC Quote, through the Attestor, signed by the Player and sent. */
async function drawThroughAttestor(w: World, reviewed = REVIEWED) {
  const { svm, player, attestor, a } = w;
  const now = w.clock();
  const windowEnd = now + 72n * 3_600n;
  const quote = await w.quote(50n * USDC, now + 600n);
  const sends: { size: number }[] = [];
  const outcome = await attestDraw(
    {
      card: MINT,
      player: player.address,
      principal: (30n * USDC).toString(),
      termsVersion: 3,
      maxFee: "300000",
      minDeadline: (now + 68n * 3_600n).toString(),
      quote,
    },
    {
      attestor,
      chain: svmChain(svm, w.lookupTables, sends),
      lookupTables: w.lookupTables,
      cc: {
        buybackWindow: async () => ({ kind: "window", windowEnd, price: 50n * USDC }),
        requestQuote: async () => {
          throw new Error("the Attestor never asks for a Quote");
        },
      },
      now: w.clock,
      ...OPEN_GATES,
      pnft: { reviewedRuleSetRevision: reviewed },
      legacy: "off",
    },
  );
  if (!outcome.ok) return outcome;
  const decoded = getTransactionDecoder().decode(
    new Uint8Array(getBase64Encoder().encode(outcome.transaction)),
  );
  const signed = await partiallySignTransaction([player.keyPair], decoded);
  const result = svm.sendTransaction(signed as never);
  svm.expireBlockhash();
  if (result instanceof FailedTransactionMetadata)
    throw new Error(`${result.err()}\n${result.meta().logs().join("\n")}`);
  expect(decodeLoan(svm.getAccount(a.loan) as never).data.state).toBe(LoanState.Drawn);
  return { ...outcome, bytes: new Uint8Array(getBase64Encoder().encode(outcome.transaction)).length };
}

function bot(w: World, quote: () => Promise<unknown>, sends: { size: number }[]) {
  const logger = recordingLogger();
  const alerts: { event: string }[] = [];
  const settler = new SettleBot({
    chain: svmChain(w.svm, w.lookupTables, sends),
    cc: {
      buybackWindow: async () => ({ kind: "no-buyback" }),
      requestQuote: async () => ({ kind: "quote", quote: (await quote()) as never }),
    },
    bot: w.bot,
    logger,
    settings: {
      discoveryIntervalSecs: 100_000_000,
      retryBaseSecs: 15,
      retryMaxSecs: 300,
      minBotLamports: 0n,
      graceRetrySecs: 21_600,
      deadlineSlackSecs: 2,
      forfeitSlackSecs: 45,
    },
    now: () => Number(w.clock()),
    random: () => 0.5,
    settleState: memorySettleState(),
    pnftLookupTable: true,
    postAlert: async (alert) => {
      alerts.push(alert);
    },
  });
  return { settler, logger, alerts };
}

maybe(`a pNFT Loan end to end on the ${cluster} Metaplex binaries`, () => {
  it("is drawn through the Attestor in one packet, and settled by the Bot at its Deadline", async () => {
    const w = await world();
    const drawn = await drawThroughAttestor(w);
    if (!drawn.ok) throw new Error(`the Attestor refused: ${drawn.reason}: ${drawn.message}`);
    console.log(`pNFT Draw through the Attestor: ${drawn.bytes} bytes`);
    expect(drawn.bytes).toBeLessThanOrEqual(PACKET_LIMIT);
    const loan = decodeLoan(w.svm.getAccount(w.a.loan) as never).data;
    expect(loan.standard).toBe(STANDARD_PNFT);
    expect(loan.deadline).toBe(drawn.draw.deadline);

    const sends: { size: number }[] = [];
    const { settler, logger, alerts } = bot(
      w,
      async () => w.quote(50n * USDC, w.clock() + 600n, 7002n),
      sends,
    );
    await settler.tick();
    expect(logger.records.find((r) => r.event === "loan-discovered")?.fields).toMatchObject({
      loanNumber: 1n,
      standard: 1,
    });
    // not before the Deadline
    w.setClock(loan.deadline - 5n);
    await settler.tick();
    expect(sends).toEqual([]);
    w.setClock(loan.deadline + 3n);
    await settler.tick();
    const settled = logger.records.find((r) => r.event === "loan-settled");
    expect(settled?.fields).toMatchObject({ price: (50n * USDC).toString() });
    console.log(`pNFT Settle by the Bot: ${sends[0]?.size} bytes`);
    expect(sends[0]?.size).toBeLessThanOrEqual(PACKET_LIMIT);
    expect(logger.records.some((r) => r.event === "quote-invalid")).toBe(false);
    expect(alerts).toEqual([]);

    expect(w.svm.getAccount(w.a.loan).exists).toBe(false);
    const pool = w.svm.getAccount(w.poolToken);
    expect(pool.exists && new DataView(pool.data.buffer, pool.data.byteOffset).getBigUint64(64, true)).toBe(
      300n * USDC + 300_000n,
    );
    const rent = w.svm.getAccount(w.rentDestination);
    expect(rent.exists).toBe(true);
    expect(
      (await import(sdkTest("litesvm.ts"))).tokenBalance(
        w.svm,
        await findPnftTokenAddress(address("Lowovruwau5pKnA7yhGj3JiE5moXTsn7mGG6dU53S2z"), MINT),
      ),
    ).toBe(1n);
  });

  it("forfeits the pNFT to the Treasury when a valid Quote is under the debt, once the forfeiture time has come", async () => {
    const w = await world();
    const drawn = await drawThroughAttestor(w);
    if (!drawn.ok) throw new Error(`the Attestor refused: ${drawn.reason}`);
    const loan = decodeLoan(w.svm.getAccount(w.a.loan) as never).data;
    const sends: { size: number }[] = [];
    // a real, signed Quote one base unit under principal plus fee: no covering Quote
    const { settler, logger, alerts } = bot(
      w,
      async () => w.quote(30_299_999n, w.clock() + 600n, 7003n),
      sends,
    );
    await settler.tick();
    const at = forfeitStart(loan.windowEnd, loan.drawnAt);
    w.setClock(at - 100n);
    await settler.tick();
    expect(sends).toEqual([]);
    w.setClock(at + 46n);
    await settler.tick();
    expect(logger.records.some((r) => r.event === "loan-forfeit-sent")).toBe(true);
    console.log(`pNFT forfeiture by the Bot: ${sends.at(-1)?.size} bytes`);
    expect(w.svm.getAccount(w.a.loan).exists).toBe(false);
    expect(
      (await import(sdkTest("litesvm.ts"))).tokenBalance(
        w.svm,
        await findPnftTokenAddress(w.treasury.address, MINT),
      ),
    ).toBe(1n);
    const [config] = await findConfigPda();
    const decoded = decodeConfig(w.svm.getAccount(config) as never).data;
    expect(decoded.forfeitedUnpaid).toBe(30n * USDC);
    expect(alerts.map((a) => a.event).filter((e) => e !== "unsettled-at-window-end")).toEqual([
      "forfeit-sent",
    ]);
  });

  it("has a table nobody can change: frozen, not deactivated, holding the planned addresses", async () => {
    const w = await world();
    const [[table, addresses]] = Object.entries(w.lookupTables) as [[Address, Address[]]];
    const account = w.svm.getAccount(table);
    expect(account.exists).toBe(true);
    const { data } = decodeAddressLookupTable(account as never);
    expect(data.authority.__option).toBe("None");
    expect([...data.addresses]).toEqual(addresses);
    expect(addresses.length).toBeGreaterThan(12);
  });

  it("refuses a rule set whose latest revision is not the reviewed one, signs nothing, and the Loan stays undrawn", async () => {
    const w = await world();
    for (const wrong of [REVIEWED - 1, REVIEWED + 1]) {
      const refused = await drawThroughAttestor(w, wrong);
      expect(refused).toMatchObject({ ok: false, kind: "refused", reason: "rule-set-revision-unreviewed" });
    }
    expect(decodeLoan(w.svm.getAccount(w.a.loan) as never).data.state).toBe(LoanState.Deposited);
  });
});
