import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import {
  type CompressedCard,
  type Config,
  findKasorPda,
  KASOR_PROGRAM_ADDRESS,
  type Loan,
  LoanState,
} from "@kasor/sdk";
import {
  type Address,
  address,
  generateKeyPairSigner,
  getAddressEncoder,
  type KeyPairSigner,
} from "@solana/kit";
import { findAssociatedTokenPda, TOKEN_PROGRAM_ADDRESS } from "@solana-program/token";
import type { CollectorCrypt, QuoteOutcome, WindowOutcome } from "../src/cc";
import type { BlockhashLifetime, Chain, RawAccount } from "../src/chain";
import { CORE_PROGRAM } from "../src/core";
import availableFixture from "./fixtures/available.json";
import quoteFixture from "./fixtures/quote-custody.json";

export const SERVICE_ENV = {
  RPC_URL: "https://api.devnet.solana.com",
  PROGRAM_ID: KASOR_PROGRAM_ADDRESS,
  CC_API_BASE: "https://dev-gacha.collectorcrypt.com",
};
export const BOT_ENV = {
  ...SERVICE_ENV,
  BOT_KEY_FILE: "/keys/bot.json",
  BOT_STATE_DIR: "/var/lib/kasor/bot-state",
  LOOKUP_TABLE: "Ck24TLt6CTpYRxnw9E1kzDibNXJuhyoJR6gPiKscs4Rs",
};

export const USDC = 1_000_000n;
export const TREASURY_WALLET = address("Lowovruwau5pKnA7yhGj3JiE5moXTsn7mGG6dU53S2z");
export const UNSET_TREASURY = address("11111111111111111111111111111111");
export const USDC_MINT = address("Gh9ZwEmdLJ8DscKNTkTqPbNwLNNBjuSzaG9Vp2KGtKJr");
export const CC_PROGRAM = address("CcBuyM7sDhedBGLZxivBvgZVdqzrQAG66KYHgnTTEpLF");
export const POLICY = address("6UjEiB4XzrFmxxfzchy95Vygaeo11uvstBYJTqDTbHjq");
export const COLLECTION = address("CCryptUfeFSZ3Fgc9FLeKrhLVAP67FSqi1GuVoj9CRac");
export const CARD = address("4jSyN6uPxkWwEe42to8uinQ5Pj6R8ME2hyw4yq8rKM7h");
export const CUSTODY = address("4f1Ze79zgkrfKP8r9ApcRg17QsR5TWo3gPwP6drAwc1w");

export const REAL_QUOTE = quoteFixture.response.quote;
export const REAL_WINDOW_END = 1797943524n;
export const REAL_PRICE = BigInt(availableFixture.response.amount);
export const NOW = BigInt(REAL_QUOTE.expiresAt) - 300n;

export function devnetConfig(attestor: Address, overrides: Partial<Config> = {}): Config {
  return {
    discriminator: new Uint8Array(8),
    version: 2,
    bump: 255,
    poolBump: 255,
    paused: false,
    admin: attestor,
    attestor,
    usdcMint: USDC_MINT,
    ccProgram: CC_PROGRAM,
    ccPolicy: POLICY,
    limits: {
      maxDrawBps: 7_500,
      feeBps: 100,
      minDraw: 10n * USDC,
      maxLoan: 200n * USDC,
      maxOutstanding: 1_000n * USDC,
      windowBufferSecs: 4n * 3_600n,
      minTimeLeftSecs: 2n * 3_600n,
      maxWindowSecs: 31n * 86_400n,
      longestLoanSecs: { __option: "Some", value: 900n },
    },
    outstandingPrincipal: 0n,
    funded: 100n * USDC,
    nextLoanNumber: 3n,
    treasury: TREASURY_WALLET,
    forfeitedUnpaid: 0n,
    ...overrides,
  } as Config;
}

export function loanFor(player: Address, overrides: Partial<Loan> = {}): Loan {
  return {
    discriminator: new Uint8Array(8),
    version: 3,
    bump: 255,
    custodyBump: 255,
    state: LoanState.Deposited,
    standard: 0,
    loanNumber: 2n,
    pool: address("11111111111111111111111111111111"),
    player,
    card: CARD,
    principal: 0n,
    fee: 0n,
    floor: 0n,
    windowEnd: 0n,
    deadline: 0n,
    depositedAt: NOW - 600n,
    drawnAt: 0n,
    recoveryAt: 0n,
    ...overrides,
  };
}

export function coreAsset(holder: Address): RawAccount {
  const data = new Uint8Array(120);
  data[0] = 1;
  data.set(getAddressEncoder().encode(holder), 1);
  data[33] = 2;
  data.set(getAddressEncoder().encode(COLLECTION), 34);
  return { address: CARD, owner: CORE_PROGRAM, data };
}

export async function ata(owner: Address, mint: Address = USDC_MINT): Promise<Address> {
  const [account] = await findAssociatedTokenPda({
    owner,
    tokenProgram: TOKEN_PROGRAM_ADDRESS,
    mint,
  });
  return account;
}

export async function loanAddress(card: Address = CARD): Promise<Address> {
  return (await findKasorPda("loan", card))[0];
}

export interface FakeChainState {
  config: Config;
  loans: Map<Address, Loan>;
  accounts: Map<Address, RawAccount>;
  blockhashCalls: number;
  failWith?: Error;
  /** What the DAS API answers for a compressed Card; an address it does not hold reads as no compressed Card. */
  compressed?: Map<Address, CompressedCard | null>;
  compressedFailWith?: Error;
}

export function fakeChain(state: FakeChainState): Chain {
  const guard = () => {
    if (state.failWith) throw state.failWith;
  };
  return {
    async getConfig() {
      guard();
      return state.config;
    },
    async getLoan(a) {
      guard();
      return state.loans.get(a) ?? null;
    },
    async getAccount(a) {
      guard();
      return state.accounts.get(a) ?? null;
    },
    async getLatestBlockhash(): Promise<BlockhashLifetime> {
      guard();
      state.blockhashCalls++;
      return {
        blockhash: "EETubP5AKHgjPAhzPAFcb8BAY1hMH639CWCFTqi3hq1k" as never,
        lastValidBlockHeight: 1_000n,
      };
    },
    async compressedCard(card) {
      if (state.compressedFailWith) throw state.compressedFailWith;
      return state.compressed?.get(card) ?? null;
    },
  };
}

export function fakeCc(
  window: WindowOutcome,
  quote?: QuoteOutcome,
): CollectorCrypt & { windowCalls: string[] } {
  const windowCalls: string[] = [];
  return {
    windowCalls,
    async buybackWindow(card) {
      windowCalls.push(card);
      return window;
    },
    async requestQuote() {
      if (!quote) throw new Error("no Quote set up");
      return quote;
    },
  };
}

/**
 * Collector Crypt's Core collection as dumped from devnet, the one its Core and compressed Cards are in; `frozen` sets its
 * permanent freeze delegate's flag, which stops every Card of it from moving.
 */
/** Where the dumped collection keeps its permanent freeze delegate's `frozen` flag. */
const COLLECTION_FROZEN_AT = 140;

export function collectionAccount(frozen = false): RawAccount {
  const path = fileURLToPath(
    new URL("../../../programs/kasor/tests/fixtures/cnft/collection.json", import.meta.url),
  );
  const data = new Uint8Array(Buffer.from(JSON.parse(readFileSync(path, "utf8")).data, "base64"));
  data[COLLECTION_FROZEN_AT] = frozen ? 1 : 0;
  return { address: COLLECTION, owner: CORE_PROGRAM, data };
}

export async function world(overrides: { config?: Partial<Config>; loan?: Partial<Loan> } = {}) {
  const attestor: KeyPairSigner = await generateKeyPairSigner();
  const player: KeyPairSigner = await generateKeyPairSigner();
  const state: FakeChainState = {
    config: devnetConfig(attestor.address, overrides.config),
    loans: new Map([[await loanAddress(), loanFor(player.address, overrides.loan)]]),
    accounts: new Map([
      [CARD, coreAsset(CUSTODY)],
      [COLLECTION, collectionAccount()],
      [
        await ata(player.address),
        { address: await ata(player.address), owner: TOKEN_PROGRAM_ADDRESS, data: new Uint8Array(165) },
      ],
    ]),
    blockhashCalls: 0,
  };
  return { attestor, player, state, programAddress: KASOR_PROGRAM_ADDRESS };
}

export async function lookupTableFor(collection: Address = COLLECTION): Promise<Record<Address, Address[]>> {
  const { getLookupTableAddresses } = await import("@kasor/sdk");
  const addresses = await getLookupTableAddresses({
    usdcMint: USDC_MINT,
    ccPolicy: POLICY,
    laneTreasury: address("9ZSgA3PMjeAU8K6CWzgJ8oDnhZwwSgHZu6KP3X95t7Jq"),
    rentVault: address("HypwMQDGznHy2h3mTwkTAViCnT11TxAFti1dpWeV4Vyk"),
    collection,
  });
  return { [address("Ck24TLt6CTpYRxnw9E1kzDibNXJuhyoJR6gPiKscs4Rs")]: addresses };
}

export const OPEN_GATES = {
  allowedPlayers: "everyone",
  allowance: "off",
  emails: "off",
  pnft: "off",
  legacy: "off",
  compressed: "off",
} as const;

export async function setPoolFunds(state: FakeChainState, amount: bigint): Promise<void> {
  const { findPoolTokenAddress } = await import("@kasor/sdk");
  const poolToken = await findPoolTokenAddress(state.config.usdcMint);
  const data = new Uint8Array(165);
  new DataView(data.buffer).setBigUint64(64, amount, true);
  state.accounts.set(poolToken, { address: poolToken, owner: TOKEN_PROGRAM_ADDRESS, data });
}

export async function quoteWithMemo(length: number, seller: Address = CUSTODY) {
  const { parseQuote, quoteDigest } = await import("../src/quote");
  const memo = "m".repeat(length);
  const quote = { ...REAL_QUOTE, memo };
  const parsed = parseQuote(quote);
  if ("error" in parsed) throw new Error(parsed.error);
  const digest = quoteDigest({
    ccProgram: CC_PROGRAM,
    seller,
    asset: CARD,
    paymentMint: USDC_MINT,
    quote: parsed.quote,
  });
  const data = new Uint8Array(Buffer.from(REAL_QUOTE.ed25519Instruction.data, "base64"));
  data.set(digest, 112);
  return {
    ...quote,
    ed25519Instruction: { ...quote.ed25519Instruction, data: Buffer.from(data).toString("base64") },
  };
}
