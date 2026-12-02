// The service against the real program with a legacy NFT Card, on mainnet's `cc_buyback` and Token Metadata binaries in
// LiteSVM: the Attestor's Draw is accepted by `draw_legacy`, the Bot's Settle at the Deadline goes through both programs and
// closes the emptied token account to the policy's rent destination, the Bot's forfeiture moves the Card to the Treasury, and
// a frozen Card is refused before anything is signed and named by the Bot when it cannot be sold. The world is the one
// `packages/sdk/test/legacy.test.ts` builds: mainnet policy with the quote signer and payment mint patched, the Treasury's mint
// patched. Needs `target/deploy/card_margin.so` (built on the VPS); skipped without it.
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import {
  decodeConfig,
  decodeLoan,
  findConfigPda,
  findLegacyAddresses,
  findPnftTokenAddress,
  findPoolTokenAddress,
  findProgramDataAddress,
  forfeitStart,
  getDepositLegacyInstructions,
  getFundPoolInstructionAsync,
  getInitializeInstructionAsync,
  getSetTreasuryInstructionAsync,
  LoanState,
  policyRentDestination,
  STANDARD_LEGACY,
  TOKEN_METADATA_PROGRAM_ADDRESS,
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
} from "@solana/kit";
import { FailedTransactionMetadata, type LiteSVM } from "litesvm";
import { describe, expect, it } from "vitest";
import { attestDraw } from "../src/attestor";
import { SettleBot } from "../src/bot";
import { PACKET_LIMIT } from "../src/chain";
import { recordingLogger } from "../src/log";
import { createFrozenPnftLookupTable } from "../src/pnft-table";
import { memorySettleState } from "../src/settle-state";
import { LEGACY_MINT, legacyFixtureDir } from "./legacy-fixtures";
import { collectorCryptTableEntries } from "./pnft-fixtures";
import { CC_PROGRAM, OPEN_GATES, POLICY, USDC, USDC_MINT } from "./support";
import { svmChain, svmCluster } from "./svm-chain";

const sdkTest = (name: string) =>
  fileURLToPath(new URL(`../../../packages/sdk/test/${name}`, import.meta.url));
const program = fileURLToPath(new URL("../../../target/deploy/card_margin.so", import.meta.url));
const maybe = existsSync(program) ? describe : describe.skip;

interface Flat {
  pubkey: string;
  owner: string;
  lamports: number;
  data: string;
}
const flat = (name: string): Flat =>
  JSON.parse(readFileSync(`${legacyFixtureDir}${name}.mainnet.json`, "utf8"));
const bytesOf = (account: Flat) => new Uint8Array(getBase64Encoder().encode(account.data));

function place(svm: LiteSVM, account: Flat, patch?: (data: Uint8Array) => void) {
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

const MAINNET = {
  destinationOwner: address("HiGHqwYddP5N2waqUmXPdaASpMpUEvfqPr2fSawctEb"),
  treasury: address(flat("treasury").pubkey),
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

async function world() {
  const { newSvm, send, setTokenAccount, usdcAccountOf } = await import(sdkTest("litesvm.ts"));
  const { testQuote } = await import(sdkTest("quote.ts"));
  const quoteKeys = await generateKeyPair();
  const [admin, attestor, player, bot, treasury] = await Promise.all(
    [1, 2, 3, 4, 5].map(() => generateKeyPairSigner()),
  );
  if (!admin || !attestor || !player || !bot || !treasury) throw new Error("keys");
  const svm: LiteSVM = await newSvm(admin.address);
  svm.addProgramFromFile(CC_PROGRAM, `${legacyFixtureDir}cc_buyback.mainnet.so`);
  svm.addProgramFromFile(TOKEN_METADATA_PROGRAM_ADDRESS, `${legacyFixtureDir}mpl_token_metadata.mainnet.so`);
  const usdc = getAddressEncoder().encode(USDC_MINT);
  const signer = getAddressEncoder().encode(await getAddressFromPublicKey(quoteKeys.publicKey));
  const policy = flat("policy");
  expect(address(policy.pubkey)).toBe(POLICY);
  place(svm, policy, (d) => {
    d.set(signer, 72);
    d.set(usdc, 1_164);
  });
  const rentDestination = policyRentDestination(bytesOf(policy));
  place(svm, flat("treasury"), (d) => d.set(usdc, 0));
  place(svm, flat("rent_vault"));
  for (const name of ["legacy_mint", "legacy_metadata", "legacy_edition"]) place(svm, flat(name));
  for (const who of [admin, player, bot, treasury]) svm.airdrop(who.address, lamports(10_000_000_000n));

  const a = await findLegacyAddresses({ card: LEGACY_MINT, player: player.address });
  const cardAccount = new Uint8Array(165);
  cardAccount.set(getAddressEncoder().encode(LEGACY_MINT), 0);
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

  // our own lookup table, made and frozen by the code the script runs: the legacy transactions need it
  const { table, addresses } = await createFrozenPnftLookupTable({
    cluster: svmCluster(svm, admin),
    authority: admin,
    collectorCryptEntries: collectorCryptTableEntries(),
    usdcMint: USDC_MINT,
    rentVault: address(flat("rent_vault").pubkey),
  });
  const lookupTables = { [table]: addresses } as Record<Address, Address[]>;

  await send(svm, player, await getDepositLegacyInstructions({ player, card: LEGACY_MINT }));
  const clock = () => svm.getClock().unixTimestamp;
  const quote = async (price: bigint, expiresAt: bigint, id = 7001n) => ({
    ...(await testQuote(quoteKeys, a.custody, LEGACY_MINT, price, expiresAt, id, undefined, MAINNET)),
    standard: "nft",
  });
  return {
    svm,
    admin,
    attestor,
    player,
    bot,
    treasury,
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
    freeze: () => {
      const account = svm.getAccount(a.custodyToken);
      if (!account.exists) throw new Error("no Custody token account");
      const data = new Uint8Array(account.data);
      data[108] = 2;
      svm.setAccount({ ...account, data } as never);
    },
    tokenBalance: (await import(sdkTest("litesvm.ts"))).tokenBalance as (
      svm: LiteSVM,
      token: Address,
    ) => bigint,
  };
}

type World = Awaited<ReturnType<typeof world>>;

/** A Draw of 30 USDC against a 50 USDC Quote, through the Attestor, signed by the Player and sent. */
async function drawThroughAttestor(w: World, legacy: "on" | "off" = "on") {
  const { svm, player, attestor, a } = w;
  const now = w.clock();
  const windowEnd = now + 72n * 3_600n;
  const quote = await w.quote(50n * USDC, now + 600n);
  const outcome = await attestDraw(
    {
      card: LEGACY_MINT,
      player: player.address,
      principal: (30n * USDC).toString(),
      termsVersion: 3,
      maxFee: "300000",
      minDeadline: (now + 68n * 3_600n).toString(),
      quote,
    },
    {
      attestor,
      chain: svmChain(svm, w.lookupTables, [], LEGACY_MINT),
      pnftLookupTables: w.lookupTables,
      cc: {
        buybackWindow: async () => ({ kind: "window", windowEnd, price: 50n * USDC }),
        requestQuote: async () => {
          throw new Error("the Attestor never asks for a Quote");
        },
      },
      now: w.clock,
      ...OPEN_GATES,
      legacy: legacy === "on" ? {} : "off",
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

function bot(w: World, quote: () => Promise<unknown>, sends: { size: number }[], withTable = true) {
  const logger = recordingLogger();
  const alerts: { event: string; text: string }[] = [];
  const settler = new SettleBot({
    chain: svmChain(w.svm, withTable ? w.lookupTables : {}, sends, LEGACY_MINT),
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
    pnftLookupTable: withTable,
    postAlert: async (alert) => {
      alerts.push(alert);
    },
  });
  return { settler, logger, alerts };
}

maybe("a legacy NFT Loan end to end on mainnet's Token Metadata and cc_buyback", () => {
  it("is drawn through the Attestor in one packet, and settled by the Bot at its Deadline with the flag off", async () => {
    const w = await world();
    const drawn = await drawThroughAttestor(w);
    if (!drawn.ok) throw new Error(`the Attestor refused: ${drawn.reason}: ${drawn.message}`);
    console.log(`legacy Draw through the Attestor: ${drawn.bytes} bytes`);
    expect(drawn.bytes).toBeLessThanOrEqual(PACKET_LIMIT);
    const loan = decodeLoan(w.svm.getAccount(w.a.loan) as never).data;
    expect(loan.standard).toBe(STANDARD_LEGACY);
    expect(loan.deadline).toBe(drawn.draw.deadline);
    expect(w.tokenBalance(w.svm, w.playerUsdc)).toBe(30n * USDC);

    // LEGACY_NFT_ENABLED goes off after the Draw: new Draws stop, the Loan's exits do not
    expect(await drawThroughAttestor(w, "off")).toMatchObject({ ok: false, reason: "legacy-not-enabled" });

    const sends: { size: number }[] = [];
    const { settler, logger, alerts } = bot(
      w,
      async () => w.quote(50n * USDC, w.clock() + 600n, 7002n),
      sends,
    );
    await settler.tick();
    expect(logger.records.find((r) => r.event === "loan-discovered")?.fields).toMatchObject({
      loanNumber: 1n,
      standard: 2,
    });
    w.setClock(loan.deadline - 5n);
    await settler.tick();
    expect(sends).toEqual([]);
    w.setClock(loan.deadline + 3n);
    await settler.tick();
    expect(logger.records.find((r) => r.event === "loan-settled")?.fields).toMatchObject({
      price: (50n * USDC).toString(),
    });
    console.log(`legacy Settle by the Bot: ${sends[0]?.size} bytes`);
    expect(sends[0]?.size).toBeLessThanOrEqual(PACKET_LIMIT);
    expect(logger.records.some((r) => r.event === "quote-invalid")).toBe(false);
    expect(alerts).toEqual([]);

    expect(w.svm.getAccount(w.a.loan).exists).toBe(false);
    expect(w.tokenBalance(w.svm, w.poolToken)).toBe(300n * USDC + 300_000n);
    expect(w.svm.getAccount(w.a.custodyToken).exists, "the emptied token account is closed").toBe(false);
    expect(w.svm.getAccount(w.rentDestination).exists, "its rent went to the policy's rent destination").toBe(
      true,
    );
    expect(w.tokenBalance(w.svm, await findPnftTokenAddress(MAINNET.destinationOwner, LEGACY_MINT))).toBe(1n);
  });

  it("forfeits the Card to the Treasury when a valid Quote is under the debt, once the forfeiture time has come", async () => {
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
    console.log(`legacy forfeiture by the Bot: ${sends.at(-1)?.size} bytes`);
    expect(sends.at(-1)?.size).toBeLessThanOrEqual(PACKET_LIMIT);
    expect(w.svm.getAccount(w.a.loan).exists).toBe(false);
    expect(w.tokenBalance(w.svm, await findPnftTokenAddress(w.treasury.address, LEGACY_MINT))).toBe(1n);
    const [config] = await findConfigPda();
    expect(decodeConfig(w.svm.getAccount(config) as never).data.forfeitedUnpaid).toBe(30n * USDC);
    expect(alerts.map((x) => x.event).filter((e) => e !== "unsettled-at-window-end")).toEqual([
      "forfeit-sent",
    ]);
  });

  it("without our lookup table, holds the forfeiture while a Quote covers the debt (its Settle does not fit), then forfeits in one packet for a Quote under it", async () => {
    const w = await world();
    const drawn = await drawThroughAttestor(w);
    if (!drawn.ok) throw new Error(`the Attestor refused: ${drawn.reason}`);
    const loan = decodeLoan(w.svm.getAccount(w.a.loan) as never).data;
    const sends: { size: number }[] = [];
    let price = 50n * USDC;
    let nonce = 7004n;
    const { settler, alerts } = bot(w, async () => w.quote(price, w.clock() + 600n, nonce++), sends, false);
    await settler.tick();
    w.setClock(loan.deadline + 3n);
    await settler.tick();
    expect(sends[0]?.size, "the Settle without our table").toBeGreaterThan(PACKET_LIMIT);
    const at = forfeitStart(loan.windowEnd, loan.drawnAt);
    w.setClock(at + 46n);
    await settler.tick();
    expect(w.svm.getAccount(w.a.loan).exists).toBe(true);
    const events = () => alerts.map((x) => x.event);
    expect(events()).toContain("forfeit-held-covering-quote");
    expect(events()).not.toContain("forfeit-sent");

    price = 30_299_999n;
    // after the window, the Bot looks again every GRACE_RETRY_SECS (6 hours here)
    w.setClock(at + 46n + 21_700n);
    await settler.tick();
    console.log(`legacy forfeiture by the Bot without our table: ${sends.at(-1)?.size} bytes`);
    expect(sends.at(-1)?.size).toBeLessThanOrEqual(PACKET_LIMIT);
    expect(w.svm.getAccount(w.a.loan).exists).toBe(false);
    expect(w.tokenBalance(w.svm, await findPnftTokenAddress(w.treasury.address, LEGACY_MINT))).toBe(1n);
    expect(events()).toContain("forfeit-sent");
    expect(events().filter((e) => e === "pnft-not-configured")).toHaveLength(1);
  });

  it("refuses a frozen Card in Custody before anything is signed, and the Loan stays undrawn", async () => {
    const w = await world();
    w.freeze();
    expect(await drawThroughAttestor(w)).toMatchObject({ ok: false, reason: "card-encumbered" });
    expect(decodeLoan(w.svm.getAccount(w.a.loan) as never).data.state).toBe(LoanState.Deposited);
  });

  it("names a Card frozen after the Draw when its Settle is refused by the program with LegacyCardFrozen, and sends nothing more", async () => {
    const w = await world();
    const drawn = await drawThroughAttestor(w);
    if (!drawn.ok) throw new Error(`the Attestor refused: ${drawn.reason}`);
    const loan = decodeLoan(w.svm.getAccount(w.a.loan) as never).data;
    w.freeze();
    const sends: { size: number }[] = [];
    const { settler, alerts } = bot(w, async () => w.quote(50n * USDC, w.clock() + 600n, 7004n), sends);
    await settler.tick();
    w.setClock(loan.deadline + 3n);
    await settler.tick();
    expect(sends).toHaveLength(1);
    expect(alerts.filter((x) => x.event === "legacy-card-frozen")).toHaveLength(1);
    expect(alerts.find((x) => x.event === "legacy-card-frozen")?.text).toContain("frozen in Custody");
    await settler.tick();
    expect(sends, "not sent again within the hour").toHaveLength(1);
    // the forfeiture time is far past an hour later: the Settle is looked at again, refused again, and never forfeited
    w.setClock(forfeitStart(loan.windowEnd, loan.drawnAt) + 50n);
    await settler.tick();
    expect(sends).toHaveLength(2);
    expect(alerts.filter((x) => x.event === "legacy-card-frozen")).toHaveLength(1);
    expect(alerts.map((x) => x.event)).not.toContain("forfeit-sent");
    expect(w.svm.getAccount(w.a.loan).exists).toBe(true);
    expect(w.svm.getAccount(w.a.custodyToken).exists).toBe(true);
  });
});
