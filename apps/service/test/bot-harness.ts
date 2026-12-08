import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import {
  type buildExit,
  type CardStandard,
  type CollectorCryptSettleQuote,
  type CompressedCard,
  type Config,
  findConfigPda,
  findKasorPda,
  findPnftMetadataAddress,
  getCompressedLookupTableAddresses,
  getConfigEncoder,
  getLoanEncoder,
  getPnftLookupTableAddresses,
  KASOR_PROGRAM_ADDRESS,
  type Loan,
  LoanState,
  type LookupTables,
  type LostCompressedCard,
  readCompressedCard,
  STANDARD_COMPRESSED,
  STANDARD_LEGACY,
  STANDARD_PNFT,
  transactionInstructions,
} from "@kasor/sdk";
import {
  type Address,
  address,
  generateKeyPair,
  generateKeyPairSigner,
  getAddressEncoder,
  getAddressFromPublicKey,
  getBase64Decoder,
  getCompiledTransactionMessageDecoder,
  type Instruction,
  type KeyPairSigner,
  signBytes,
  type Transaction,
} from "@solana/kit";
import { type Alert, type BotSettings, SettleBot } from "../src/bot";
import type { CollectorCrypt, QuoteOutcome } from "../src/cc";
import type { BotChain, LoanExit, RawAccount, SendResult, SimulateResult } from "../src/chain";
import { type EmailStore, type Mailer, memoryEmailStore } from "../src/email";
import { type LogRecord, recordingLogger } from "../src/log";
import { UPGRADEABLE_LOADER } from "../src/program-hash";
import { quoteDigest } from "../src/quote";
import { memorySettleState, type SettleStateStore } from "../src/settle-state";
import { LEGACY_METADATA, LEGACY_MINT } from "./legacy-fixtures";
import {
  collectorCryptTableEntries,
  FOUNDATION_RULE_SET_ADDRESS,
  PNFT_METADATA,
  PNFT_MINT,
  PNFT_RULE_SET,
} from "./pnft-fixtures";
import {
  CARD,
  CC_PROGRAM,
  CUSTODY,
  coreAsset,
  devnetConfig,
  loanAddress,
  loanFor,
  lookupTableFor,
  POLICY,
  REAL_QUOTE,
  USDC,
  USDC_MINT,
} from "./support";

const ED25519 = "Ed25519SigVerify111111111111111111111111111";
export const T0 = 1_795_000_000;
export const FLOOR = 28_050_000n;
export const SETTINGS: BotSettings = {
  discoveryIntervalSecs: 120,
  retryBaseSecs: 15,
  retryMaxSecs: 300,
  minBotLamports: 50_000_000n,
  graceRetrySecs: 21_600,
  deadlineSlackSecs: 2,
  forfeitSlackSecs: 45,
};

export const CORE_TABLE = address("Ck24TLt6CTpYRxnw9E1kzDibNXJuhyoJR6gPiKscs4Rs");
export const PNFT_TABLE = address("jg9YrwYVak6zGAuNiM5cvZnhgFe4jDpGFUXR3UDa2Mi");
export const COMPRESSED_TABLE = address("3hfF1UTKKZEP7dmcuFUQvgDxrsVgemgsmTuYmXqeBveh");

const cnftAnswer = (name: string) =>
  JSON.parse(
    readFileSync(
      fileURLToPath(new URL(`../../../programs/kasor/tests/fixtures/cnft/${name}.json`, import.meta.url)),
      "utf8",
    ),
  ).result;

/** Leaf 161 of Collector Crypt's devnet tree as the DAS API read it, held by `holder`. */
export function compressedLeaf(holder: Address, over: Partial<CompressedCard> = {}): CompressedCard {
  const read = readCompressedCard(cnftAnswer("das_get_asset"), cnftAnswer("das_get_asset_proof"), {
    depth: 20,
    canopyDepth: 14,
  });
  if (!read) throw new Error("the fixture's DAS answers do not read");
  return { ...read, owner: holder, delegate: holder, ...over };
}
export const COMPRESSED_CARD = compressedLeaf(address("11111111111111111111111111111111")).card;

/** A transaction the Bot handed to the chain, read back out of its compiled bytes. */
export interface Handed {
  feePayer: { address: Address };
  instructions: Instruction[];
  tables: Address[];
  signed: boolean;
}

export class Harness {
  now = T0;
  loans = new Map<Address, Loan>();
  sent: Handed[] = [];
  config: Partial<Config> = {};
  /** Our lookup tables cannot be loaded, though the Bot was started with them. */
  tablesUnloadable = false;
  blockhashFails = false;
  buildExit: typeof buildExit | undefined;
  private tables!: Record<CardStandard, LookupTables>;
  quoteCalls = 0;
  discoveryCalls = 0;
  alerts: Alert[] = [];
  logger = recordingLogger();
  quote: () => QuoteOutcome = () => ({
    kind: "quote",
    quote: {
      ...REAL_QUOTE,
      price: "28050000",
      treasury: REAL_QUOTE.treasury,
    } as unknown as CollectorCryptSettleQuote,
  });
  simulated: Handed[] = [];
  simulateResult: (input: { instructions: Instruction[] }, n: number) => SimulateResult = () => ({
    ok: true,
  });
  sendResult: (n: number) => SendResult = () => ({ ok: true, signature: "SIG" });
  discoveryFails = false;
  alertFails = false;
  exit: LoanExit | null = null;
  exitFails = false;
  exitAsked: bigint[] = [];
  balance = 1_000_000_000n;
  statuses = new Map<string, "confirmed" | "failed" | "unknown">();
  emails: EmailStore = memoryEmailStore();
  mails: { to: string; subject: string; text: string }[] = [];
  quoteKey!: CryptoKeyPair;
  rawQuotes = false;
  policyMissing = false;
  policyData?: Uint8Array;
  accounts = new Map<Address, RawAccount>();
  rentDestination: Address = "8qbHbw2BbbTHBW1sbeqakYXVKRQM8Ne7pLK7m6CVfeR" as Address;
  watchedRevision: number | undefined;
  notices: { event: string; text: string }[] = [];
  expectedCcHash: string | undefined;
  noticeFails = false;
  pnftTable = true;
  compressedTable = true;
  /** What the DAS API answers for a compressed Card now, and for it read as lost. */
  compressed = new Map<Address, CompressedCard | null>();
  lost = new Map<Address, LostCompressedCard | "not-lost" | null>();
  /** Answers `lostCompressedCard` gives first, one per read, before falling back to `lost`. */
  lostAnswers: (LostCompressedCard | "not-lost" | null)[] = [];
  mailerFails: () => boolean = () => false;
  mailerDelivers = true;
  landed = new Set<string>();
  settleState: SettleStateStore = memorySettleState();
  sendThrowsAfterBroadcast = false;
  throwingCards = new Set<Address>();
  stateAtBroadcast: (unknown | null)[] = [];
  cards = new Map<Address, Address>();
  loanAddr!: Address;
  player!: Address;
  bot!: SettleBot;
  signer!: KeyPairSigner;

  private async loadTables() {
    const pnft = {
      [PNFT_TABLE]: await getPnftLookupTableAddresses({
        collectorCryptEntries: collectorCryptTableEntries(),
        usdcMint: USDC_MINT,
        rentVault: address(REAL_QUOTE.rentVault),
      }),
    };
    const compressed = {
      [COMPRESSED_TABLE]: await getCompressedLookupTableAddresses({
        collectorCryptEntries: collectorCryptTableEntries(),
        usdcMint: USDC_MINT,
        rentVault: address(REAL_QUOTE.rentVault),
        destinations: [address(REAL_QUOTE.destinationOwner)],
      }),
    };
    this.tables = { core: await lookupTableFor(), pnft, legacy: pnft, compressed };
  }

  private handed(transaction: Transaction): Handed {
    const compiled = getCompiledTransactionMessageDecoder().decode(transaction.messageBytes);
    const lookups = "addressTableLookups" in compiled ? (compiled.addressTableLookups ?? []) : [];
    return {
      feePayer: { address: compiled.staticAccounts[0] as Address },
      instructions: transactionInstructions(transaction, {
        ...this.tables.core,
        ...this.tables.pnft,
        ...this.tables.compressed,
      }),
      tables: lookups.map((lookup) => lookup.lookupTableAddress),
      signed: Object.values(transaction.signatures).every((signature) => signature !== null),
    };
  }

  static async create(loanOverrides: Partial<Loan> = {}, settings: Partial<BotSettings> = {}) {
    const h = new Harness();
    await h.loadTables();
    h.quoteKey = await generateKeyPair();
    h.signer = await generateKeyPairSigner();
    h.loanAddr = await loanAddress();
    const player = (await generateKeyPairSigner()).address;
    h.player = player;
    h.loans.set(h.loanAddr, drawnLoan(player, loanOverrides));
    h.cards.set(CARD, h.loanAddr);
    h.bot = h.build(settings);
    return h;
  }

  async signedQuote(options: {
    price: bigint | string;
    card?: Address;
    custody?: Address;
    expiresAt?: number;
    key?: CryptoKeyPair;
    standard?: string | null;
  }): Promise<CollectorCryptSettleQuote> {
    const key = options.key ?? this.quoteKey;
    const { standard: recorded, ...recordedRest } = REAL_QUOTE as typeof REAL_QUOTE & { standard?: string };
    const standard = options.standard === undefined ? recorded : (options.standard ?? undefined);
    const base = {
      ...recordedRest,
      price: String(options.price),
      ...(standard === undefined ? {} : { standard }),
    } as unknown as CollectorCryptSettleQuote;
    const expiresAt = options.expiresAt ?? this.now + 600;
    const full = { ...base, expiresAt };
    const digest = quoteDigest({
      ccProgram: CC_PROGRAM,
      seller: options.custody ?? CUSTODY,
      asset: options.card ?? CARD,
      paymentMint: USDC_MINT,
      quote: full,
    });
    const signature = await signBytes(key.privateKey, digest);
    const data = new Uint8Array(144);
    const view = new DataView(data.buffer);
    data.set([1, 0], 0);
    for (const [at, value] of [
      [2, 48],
      [4, 0xffff],
      [6, 16],
      [8, 0xffff],
      [10, 112],
      [12, 32],
      [14, 0xffff],
    ] as const) {
      view.setUint16(at, value, true);
    }
    data.set(getAddressEncoder().encode(await getAddressFromPublicKey(key.publicKey)), 16);
    data.set(signature, 48);
    data.set(digest, 112);
    return { ...full, ed25519Instruction: { programId: ED25519, data: getBase64Decoder().decode(data) } };
  }

  private async policyAccount() {
    if (this.policyData) return { address: POLICY, owner: CC_PROGRAM, data: this.policyData };
    const data = new Uint8Array(1_932);
    data.set(getAddressEncoder().encode(await getAddressFromPublicKey(this.quoteKey.publicKey)), 72);
    data.set(getAddressEncoder().encode(this.rentDestination), 1_676);
    return { address: POLICY, owner: CC_PROGRAM, data };
  }

  static async createPnft(
    loanOverrides: Partial<Loan> = {},
    settings: Partial<BotSettings> = {},
    watchedRevision?: number,
  ) {
    const h = new Harness();
    await h.loadTables();
    h.watchedRevision = watchedRevision;
    h.quoteKey = await generateKeyPair();
    h.signer = await generateKeyPairSigner();
    h.loanAddr = await loanAddress(PNFT_MINT);
    h.player = (await generateKeyPairSigner()).address;
    h.loans.set(
      h.loanAddr,
      drawnLoan(h.player, { card: PNFT_MINT, standard: STANDARD_PNFT, ...loanOverrides }),
    );
    h.cards.set(PNFT_MINT, h.loanAddr);
    h.accounts.set(await findPnftMetadataAddress(PNFT_MINT), PNFT_METADATA);
    h.accounts.set(FOUNDATION_RULE_SET_ADDRESS, PNFT_RULE_SET);
    h.quote = () => ({
      kind: "quote",
      quote: {
        ...REAL_QUOTE,
        price: "28050000",
        standard: "pnft",
      } as unknown as CollectorCryptSettleQuote,
    });
    h.bot = h.build(settings);
    return h;
  }

  static async createLegacy(loanOverrides: Partial<Loan> = {}, settings: Partial<BotSettings> = {}) {
    const h = new Harness();
    await h.loadTables();
    h.quoteKey = await generateKeyPair();
    h.signer = await generateKeyPairSigner();
    h.loanAddr = await loanAddress(LEGACY_MINT);
    h.player = (await generateKeyPairSigner()).address;
    h.loans.set(
      h.loanAddr,
      drawnLoan(h.player, { card: LEGACY_MINT, standard: STANDARD_LEGACY, ...loanOverrides }),
    );
    h.cards.set(LEGACY_MINT, h.loanAddr);
    h.accounts.set(await findPnftMetadataAddress(LEGACY_MINT), LEGACY_METADATA);
    h.quote = () => ({
      kind: "quote",
      quote: {
        ...REAL_QUOTE,
        price: "28050000",
        standard: "nft",
      } as unknown as CollectorCryptSettleQuote,
    });
    h.bot = h.build(settings);
    return h;
  }

  static async createCompressed(loanOverrides: Partial<Loan> = {}, settings: Partial<BotSettings> = {}) {
    const h = new Harness();
    await h.loadTables();
    h.quoteKey = await generateKeyPair();
    h.signer = await generateKeyPairSigner();
    h.loanAddr = await loanAddress(COMPRESSED_CARD);
    h.player = (await generateKeyPairSigner()).address;
    h.loans.set(
      h.loanAddr,
      drawnLoan(h.player, { card: COMPRESSED_CARD, standard: STANDARD_COMPRESSED, ...loanOverrides }),
    );
    h.cards.set(COMPRESSED_CARD, h.loanAddr);
    const [custody] = await findKasorPda("custody", COMPRESSED_CARD);
    h.compressed.set(COMPRESSED_CARD, compressedLeaf(custody));
    h.lost.set(COMPRESSED_CARD, "not-lost");
    h.quote = () => ({
      kind: "quote",
      quote: {
        ...REAL_QUOTE,
        price: "28050000",
        standard: "cnft-core",
      } as unknown as CollectorCryptSettleQuote,
    });
    h.bot = h.build(settings);
    return h;
  }

  installCcBuyback(elf: Uint8Array, tested: Uint8Array = elf, settings: Partial<BotSettings> = {}) {
    const data = address("4f1Ze79zgkrfKP8r9ApcRg17QsR5TWo3gPwP6drAwc1w");
    const program = new Uint8Array(36);
    program[0] = 2;
    program.set(getAddressEncoder().encode(data), 4);
    const programData = new Uint8Array(45 + elf.length + 16);
    programData[0] = 3;
    programData.set(elf, 45);
    this.accounts.set(CC_PROGRAM, { address: CC_PROGRAM, owner: UPGRADEABLE_LOADER, data: program });
    this.accounts.set(data, { address: data, owner: UPGRADEABLE_LOADER, data: programData });
    this.expectedCcHash = createHash("sha256").update(tested).digest("hex");
    this.bot = this.build(settings);
  }

  loanOf(): Loan {
    const loan = this.loans.get(this.loanAddr);
    if (!loan) throw new Error("the Loan is gone");
    return loan;
  }

  async addLoan(card: Address, overrides: Partial<Loan> = {}) {
    const [loanAddr] = await findKasorPda("loan", card);
    this.loans.set(loanAddr, drawnLoan(this.player, { card, loanNumber: 50n, ...overrides }));
    this.cards.set(card, loanAddr);
    return loanAddr;
  }

  build(settings: Partial<BotSettings> = {}) {
    const chain: BotChain = {
      getConfig: async () => devnetConfig(this.signer.address, this.config),
      getLoan: async (a) => this.loans.get(a) ?? null,
      getAccount: async (a) => {
        if (this.throwingCards.has(a)) throw new Error("the account could not be read");
        const served = this.accounts.get(a);
        if (served) return served;
        if (a === POLICY) return this.policyMissing ? null : this.policyAccount();
        const loan = this.loans.get(a);
        if (loan)
          return {
            address: a,
            owner: KASOR_PROGRAM_ADDRESS,
            data: new Uint8Array(getLoanEncoder().encode(loan)),
          };
        if (a === (await findConfigPda())[0])
          return {
            address: a,
            owner: KASOR_PROGRAM_ADDRESS,
            data: new Uint8Array(getConfigEncoder().encode(devnetConfig(this.signer.address, this.config))),
          };
        const standard = this.loans.get(this.cards.get(a) as Address)?.standard;
        const notCore =
          standard === STANDARD_PNFT || standard === STANDARD_LEGACY || standard === STANDARD_COMPRESSED;
        return this.cards.has(a) && !notCore ? coreAsset(CUSTODY) : null;
      },
      getLatestBlockhash: async () => {
        if (this.blockhashFails) throw new Error("the blockhash could not be fetched");
        return {
          blockhash: "EETubP5AKHgjPAhzPAFcb8BAY1hMH639CWCFTqi3hq1k" as never,
          lastValidBlockHeight: 1n,
        };
      },
      listDrawnLoans: async () => {
        this.discoveryCalls++;
        if (this.discoveryFails) throw new Error("rpc down");
        return [...this.loans]
          .filter(([, l]) => l.state === LoanState.Drawn)
          .map(([address, loan]) => ({ address, loan }));
      },
      listUndrawnCompressedLoans: async () =>
        [...this.loans]
          .filter(([, l]) => l.state === LoanState.Deposited && l.standard === STANDARD_COMPRESSED)
          .map(([address, loan]) => ({ address, loan })),
      exitOf: async (_loan, loanNumber) => {
        this.exitAsked.push(loanNumber);
        if (this.exitFails) throw new Error("history unavailable");
        return this.exit;
      },
      getBalance: async () => this.balance,
      signatureStatus: async (signature) => this.statuses.get(signature) ?? "unknown",
      findAttestedDraw: async (_loan, attestorSignature) => this.landed.has(attestorSignature),
      lookupTableFor: async (standard) =>
        this.tablesUnloadable ||
        (standard === "compressed" ? !this.compressedTable : standard !== "core" && !this.pnftTable)
          ? null
          : this.tables[standard],
      compressedCard: async (card) => this.compressed.get(card) ?? null,
      lostCompressedCard: async (card) =>
        this.lostAnswers.length > 0 ? (this.lostAnswers.shift() ?? null) : (this.lost.get(card) ?? null),
      simulateTransaction: async (transaction) => {
        const input = this.handed(transaction);
        this.simulated.push(input);
        return this.simulateResult(input, this.simulated.length);
      },
      sendTransaction: async ({ transaction, beforeBroadcast }) => {
        const input = this.handed(transaction);
        this.sent.push(input);
        const pending = { signature: `BROADCAST${this.sent.length}`, lastValidBlockHeight: 5n };
        await beforeBroadcast?.(pending);
        this.stateAtBroadcast.push(
          await this.settleState.get(this.cardOfLastSend(input), this.loanNumberOfLastSend()),
        );
        if (this.sendThrowsAfterBroadcast) throw new Error("rpc error after the broadcast");
        const result = this.sendResult(this.sent.length);
        if (result.ok) {
          const touched = (input.instructions.at(-1)?.accounts ?? []).map((a) => a.address);
          for (const [card, loanAddr] of this.cards)
            if (touched.includes(card) || touched.includes(loanAddr)) this.loans.delete(loanAddr);
        }
        return result;
      },
    };
    const cc: CollectorCrypt = {
      buybackWindow: async () => ({ kind: "no-buyback" }),
      requestQuote: async (request) => {
        this.quoteCalls++;
        const outcome = this.quote();
        if (outcome.kind !== "quote" || this.rawQuotes) return outcome;
        return {
          kind: "quote",
          quote: await this.signedQuote({
            price: outcome.quote.price,
            card: request.card as Address,
            custody: request.custody as Address,
            standard: (outcome.quote as { standard?: string }).standard ?? null,
          }),
        };
      },
    };
    return new SettleBot({
      chain,
      cc,
      bot: this.signer,
      ...(this.buildExit ? { buildExit: this.buildExit } : {}),
      logger: this.logger,
      settings: { ...SETTINGS, ...settings },
      now: () => this.now,
      random: () => 0.5,
      emails: this.emails,
      settleState: this.settleState,
      pnftLookupTable: this.pnftTable,
      compressedLookupTable: this.compressedTable,
      ...(this.expectedCcHash === undefined
        ? {}
        : {
            ccBuybackWatch: {
              expectedHash: this.expectedCcHash,
              notify: async (notice: { event: string; text: string }) => {
                if (this.noticeFails) throw new Error("webhook answered 500");
                this.notices.push(notice);
              },
            },
          }),
      ...(this.watchedRevision === undefined
        ? {}
        : {
            ruleSetWatch: {
              reviewedRevision: this.watchedRevision,
              notify: async (notice: { event: string; text: string }) => {
                if (this.noticeFails) throw new Error("webhook answered 500");
                this.notices.push(notice);
              },
            },
          }),
      mailer: {
        name: this.mailerDelivers ? "test sender" : "logging (no email is sent)",
        send: async (message) => {
          if (this.mailerFails()) throw new Error(`could not send to ${message.to}`);
          if (this.mailerDelivers) this.mails.push(message);
          return { delivered: this.mailerDelivers };
        },
      } satisfies Mailer,
      postAlert: async (alert) => {
        if (this.alertFails) throw new Error("webhook answered 500");
        this.alerts.push(alert);
      },
    });
  }

  private cardOfLastSend(input: { instructions: Instruction[] }): Address {
    const touched = (input.instructions.at(-1)?.accounts ?? []).map((a) => a.address);
    return [...this.cards.keys()].find((c) => touched.includes(c)) ?? CARD;
  }

  private loanNumberOfLastSend(): bigint {
    return 2n;
  }

  at(offset: number) {
    this.now = T0 + offset;
  }
  events(name: string): LogRecord[] {
    return this.logger.records.filter((r) => r.event === name);
  }
}

export function drawnLoan(player: Address, overrides: Partial<Loan> = {}): Loan {
  return loanFor(player, {
    state: LoanState.Drawn,
    principal: 20n * USDC,
    fee: 200_000n,
    floor: FLOOR,
    drawnAt: BigInt(T0 - 900),
    deadline: BigInt(T0 + 600),
    windowEnd: BigInt(T0 + 3_600),
    recoveryAt: BigInt(T0 + 3_000),
    ...overrides,
  });
}
