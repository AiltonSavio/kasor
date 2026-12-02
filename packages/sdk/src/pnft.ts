import {
  AccountRole,
  type Address,
  address,
  getAddressDecoder,
  getAddressEncoder,
  getProgramDerivedAddress,
  type Instruction,
  type TransactionSigner,
} from "@solana/kit";
import { getSetComputeUnitLimitInstruction } from "@solana-program/compute-budget";
import { findAssociatedTokenPda, TOKEN_PROGRAM_ADDRESS } from "@solana-program/token";
import { type CollectorCryptQuote, type CollectorCryptSettleQuote, getVerificationInstruction } from "./draw";
import {
  CARD_MARGIN_PROGRAM_ADDRESS,
  findConfigPda,
  findPoolAuthorityPda,
  getDepositPnftInstructionAsync,
  getDrawPnftInstructionAsync,
  getForfeitPnftInstructionAsync,
  getReclaimPnftInstructionAsync,
  getSettlePnftInstructionAsync,
} from "./generated";
import { findCardMarginPda, findClaimTokenAddress, findPoolTokenAddress } from "./pool";

export const TOKEN_METADATA_PROGRAM_ADDRESS = address("metaqbxxUerdq28cj1RbAWkYQm3ybzjb6a8bt518x1s");
export const AUTH_RULES_PROGRAM_ADDRESS = address("auth9SigNpDKz4sJJ1DfCTuZrZNSAgh9sFD3rboVmgg");
/** The Metaplex Foundation Rule Set, the same address on both clusters. */
export const FOUNDATION_RULE_SET_ADDRESS = address("eBJLFYPxJmMGKuFwpDWkzxZeUrad92kZRC5BJLpzyT9");
/** Collector Crypt's pNFT collection, the same address on both clusters. */
export const COLLECTOR_CRYPT_PNFT_COLLECTION = address("CCryptWBYktukHDQ2vHGtVcmtjXxYzvw8XNVY64YN2Yf");
const CC_BUYBACK_PROGRAM = address("CcBuyM7sDhedBGLZxivBvgZVdqzrQAG66KYHgnTTEpLF");

/** `Loan.standard`: 0 is a Metaplex Core asset, 1 a programmable NFT, 2 a legacy NFT (`STANDARD_LEGACY`). */
export const STANDARD_CORE = 0;
export const STANDARD_PNFT = 1;

/**
 * Compute-unit limits for the pNFT transactions: the measured use in the tests with the real Token Metadata, Auth Rules and
 * `cc_buyback` binaries of both clusters (Deposit about 260,000; Draw about 92,000; Reclaim about 262,000; Settle about
 * 397,000; forfeiture about 267,000), with room. A pNFT transfer alone costs 74,000 to 114,000.
 */
export const PNFT_DEPOSIT_COMPUTE_UNIT_LIMIT = 400_000;
export const PNFT_DRAW_COMPUTE_UNIT_LIMIT = 200_000;
export const PNFT_RECLAIM_COMPUTE_UNIT_LIMIT = 400_000;
export const PNFT_SETTLE_COMPUTE_UNIT_LIMIT = 600_000;
export const PNFT_FORFEIT_COMPUTE_UNIT_LIMIT = 400_000;

/** The longest Quote memo, in bytes, that `settle_pnft` accepts; the program's `PNFT_SETTLE_MEMO_MAX_LEN`. */
export const PNFT_SETTLE_MEMO_MAX_LEN = 100;

/** Throws before anything is signed when the memo is one the program's pNFT Settle would refuse. */
function assertPnftSettleMemo(memo: string): void {
  const length = new TextEncoder().encode(memo).length;
  if (length > PNFT_SETTLE_MEMO_MAX_LEN) {
    throw new Error(
      `the Quote's memo is ${length} bytes, over the ${PNFT_SETTLE_MEMO_MAX_LEN}-byte limit of a pNFT Settle: the Card could not be sold`,
    );
  }
}

// ------------------------------------------------------------------------------------------------ addresses

type Seeds = Parameters<typeof getProgramDerivedAddress>[0]["seeds"];

async function pda(programAddress: Address, seeds: Seeds): Promise<Address> {
  const [found] = await getProgramDerivedAddress({ programAddress, seeds });
  return found;
}

const encode = (a: Address) => getAddressEncoder().encode(a);

export function findPnftMetadataAddress(mint: Address): Promise<Address> {
  return pda(TOKEN_METADATA_PROGRAM_ADDRESS, [
    "metadata",
    encode(TOKEN_METADATA_PROGRAM_ADDRESS),
    encode(mint),
  ]);
}

export function findPnftEditionAddress(mint: Address): Promise<Address> {
  return pda(TOKEN_METADATA_PROGRAM_ADDRESS, [
    "metadata",
    encode(TOKEN_METADATA_PROGRAM_ADDRESS),
    encode(mint),
    "edition",
  ]);
}

/** The TokenRecord of a pNFT's token account. */
export function findTokenRecordAddress(mint: Address, token: Address): Promise<Address> {
  return pda(TOKEN_METADATA_PROGRAM_ADDRESS, [
    "metadata",
    encode(TOKEN_METADATA_PROGRAM_ADDRESS),
    encode(mint),
    "token_record",
    encode(token),
  ]);
}

/** The associated token account of `owner` for a pNFT mint (classic SPL Token). */
export async function findPnftTokenAddress(owner: Address, mint: Address): Promise<Address> {
  const [token] = await findAssociatedTokenPda({ owner, tokenProgram: TOKEN_PROGRAM_ADDRESS, mint });
  return token;
}

/** A holder's token account and its TokenRecord. */
async function holding(owner: Address, mint: Address) {
  const token = await findPnftTokenAddress(owner, mint);
  return { token, record: await findTokenRecordAddress(mint, token) };
}

/** Every address a pNFT instruction derives from the mint and the Player. */
export async function findPnftAddresses(input: { card: Address; player: Address }) {
  const { card, player } = input;
  const [custody] = await findCardMarginPda("custody", card);
  const [loan] = await findCardMarginPda("loan", card);
  const custodyHolding = await holding(custody, card);
  const playerHolding = await holding(player, card);
  return {
    loan,
    custody,
    metadata: await findPnftMetadataAddress(card),
    edition: await findPnftEditionAddress(card),
    custodyToken: custodyHolding.token,
    custodyRecord: custodyHolding.record,
    playerToken: playerHolding.token,
    playerRecord: playerHolding.record,
  };
}

// ------------------------------------------------------------------------------------------------ decoding

/** What the program and the pre-flight read out of a Token Metadata `Metadata` account. */
export interface PnftMetadata {
  mint: Address;
  tokenStandard: number | null;
  collection: { verified: boolean; key: Address } | null;
  /** Collection details are present: the Metadata is a collection's own NFT, not a member's. */
  hasCollectionDetails: boolean;
  hasProgrammableConfig: boolean;
  ruleSet: Address | null;
}

const NAME_MAX = 32;
const SYMBOL_MAX = 10;
const URI_MAX = 200;
const CREATORS_MAX = 5;
export const TOKEN_STANDARD_PROGRAMMABLE_NFT = 4;

class Reader {
  private at = 0;
  private readonly view: DataView;
  constructor(private readonly data: Uint8Array) {
    this.view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  }

  take(n: number): Uint8Array | null {
    if (this.at + n > this.data.length) return null;
    const slice = this.data.subarray(this.at, this.at + n);
    this.at += n;
    return slice;
  }

  u8(): number | null {
    const b = this.take(1);
    return b ? b[0] : null;
  }

  u32(): number | null {
    return this.take(4) ? this.view.getUint32(this.at - 4, true) : null;
  }

  /** Borsh's `bool` and `Option` tag: only 0 and 1. */
  flag(): boolean | null {
    const b = this.u8();
    return b === 0 ? false : b === 1 ? true : null;
  }

  key(): Address | null {
    const b = this.take(32);
    return b ? getAddressDecoder().decode(b) : null;
  }

  /** A length-prefixed string of at most `max` bytes that is valid UTF-8, as Borsh requires of a `String`. */
  skipString(max: number): boolean {
    const len = this.u32();
    if (len === null || len > max) return false;
    const bytes = this.take(len);
    if (bytes === null) return false;
    try {
      new TextDecoder("utf-8", { fatal: true }).decode(bytes);
      return true;
    } catch {
      return false;
    }
  }
}

/**
 * Decodes a `Metadata` account up to and including its programmable configuration, with every length and tag bounded.
 * Mirrors the program's `decode_metadata` and shares its test vectors; `null` for anything either would refuse.
 */
export function decodePnftMetadata(data: Uint8Array): PnftMetadata | null {
  const r = new Reader(data);
  if (r.u8() !== 4) return null;
  if (!r.take(32)) return null;
  const mint = r.key();
  if (!mint) return null;
  if (!r.skipString(NAME_MAX) || !r.skipString(SYMBOL_MAX) || !r.skipString(URI_MAX)) return null;
  if (!r.take(2)) return null;
  const creators = r.flag();
  if (creators === null) return null;
  if (creators) {
    const count = r.u32();
    if (count === null || count > CREATORS_MAX) return null;
    for (let i = 0; i < count; i++) {
      // The creator's address, the verified flag (a Borsh bool) and the share.
      if (!r.take(32) || r.flag() === null || r.u8() === null) return null;
    }
  }
  if (r.flag() === null || r.flag() === null) return null;
  const nonce = r.flag();
  if (nonce === null || (nonce && r.u8() === null)) return null;
  const standardSome = r.flag();
  if (standardSome === null) return null;
  let tokenStandard: number | null = null;
  if (standardSome) {
    tokenStandard = r.u8();
    if (tokenStandard === null || tokenStandard > 5) return null;
  }
  const collectionSome = r.flag();
  if (collectionSome === null) return null;
  let collection: PnftMetadata["collection"] = null;
  if (collectionSome) {
    const verified = r.flag();
    const key = r.key();
    if (verified === null || !key) return null;
    collection = { verified, key };
  }
  const uses = r.flag();
  if (uses === null) return null;
  if (uses) {
    const method = r.u8();
    if (method === null || method > 2 || !r.take(16)) return null;
  }
  const hasCollectionDetails = r.flag();
  if (hasCollectionDetails === null) return null;
  if (hasCollectionDetails) {
    const variant = r.u8();
    if (variant === null || variant > 1 || !r.take(8)) return null;
  }
  const config = r.flag();
  if (config === null) return null;
  if (!config) {
    return {
      mint,
      tokenStandard,
      collection,
      hasCollectionDetails,
      hasProgrammableConfig: false,
      ruleSet: null,
    };
  }
  if (r.u8() !== 0) return null;
  const ruleSetSome = r.flag();
  if (ruleSetSome === null) return null;
  const ruleSet = ruleSetSome ? r.key() : null;
  if (ruleSetSome && !ruleSet) return null;
  return { mint, tokenStandard, collection, hasCollectionDetails, hasProgrammableConfig: true, ruleSet };
}

/** What a Metadata names as its rule set, read leniently for an exit. */
export type NamedRuleSet = { kind: "none" } | { kind: "some"; key: Address } | { kind: "unknown" };

/**
 * Walks a `Metadata` account only as far as its rule set, tolerating what `decodePnftMetadata` refuses (string lengths and
 * contents, creators, use methods, anything after the configuration). `unknown` when a tag or a length does not fit, and
 * for a token standard Metaplex does not define: the exit then passes what it has and Token Metadata decides. Mirrors the
 * program's `decode_named_rule_set` and shares its test vectors (`packages/sdk/test/pnft.test.ts`).
 */
export function decodeNamedRuleSet(data: Uint8Array): NamedRuleSet {
  const unknown: NamedRuleSet = { kind: "unknown" };
  const r = new Reader(data);
  if (r.u8() !== 4) return unknown;
  if (!r.take(64)) return unknown; // update authority and mint
  for (let i = 0; i < 3; i++) {
    const len = r.u32();
    if (len === null || !r.take(len)) return unknown;
  }
  if (!r.take(2)) return unknown;
  const creators = r.flag();
  if (creators === null) return unknown;
  if (creators) {
    const count = r.u32();
    if (count === null || !r.take(count * 34)) return unknown;
  }
  if (!r.take(2)) return unknown; // primary sale happened, is mutable
  const nonce = r.flag();
  if (nonce === null || (nonce && !r.take(1))) return unknown;
  const standard = r.flag();
  if (standard === null) return unknown;
  if (standard) {
    const value = r.u8();
    if (value === null || value > 5) return unknown;
  }
  const collection = r.flag();
  if (collection === null || (collection && !r.take(33))) return unknown;
  const uses = r.flag();
  if (uses === null) return unknown;
  if (uses) {
    // The use method is 0 to 2; a value Metaplex does not define may come with another width, so it is not skipped blindly.
    const method = r.u8();
    if (method === null || method > 2 || !r.take(16)) return unknown;
  }
  const details = r.flag();
  if (details === null) return unknown;
  if (details) {
    const variant = r.u8();
    if (variant === null || variant > 1 || !r.take(8)) return unknown;
  }
  const config = r.flag();
  if (config === null) return unknown;
  if (!config) return { kind: "none" };
  if (r.u8() !== 0) return unknown;
  const some = r.flag();
  if (some === null) return unknown;
  if (!some) return { kind: "none" };
  const key = r.key();
  return key ? { kind: "some", key } : unknown;
}

/**
 * The number of the latest revision in a Metaplex Auth Rules rule set account (devnet 2, mainnet 8 at the time of the spike):
 * byte 0 is the key (1); bytes 1..9 the offset of the revision map; the map is the key (1), a `u32` count N and N `u64`
 * offsets, ascending, the first being 9; the latest revision is N - 1. Throws for anything that is not such an account.
 * The Attestor and the pre-flight refuse a pNFT Draw when this differs from the number reviewed for the cluster.
 */
export function latestRuleSetRevision(data: Uint8Array): number {
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  if (data.length < 9 || data[0] !== 1) throw new Error("not a rule set account: wrong key or too short");
  const map = Number(view.getBigUint64(1, true));
  if (!Number.isSafeInteger(map) || map > data.length)
    throw new Error("the revision map is past the end of the account");
  const rest = data.length - map;
  if (rest < 5 || data[map] !== 1) throw new Error("the revision map has the wrong key or is cut short");
  const count = view.getUint32(map + 1, true);
  if (count === 0 || rest !== 5 + 8 * count)
    throw new Error("the revision map's length does not match its count");
  let last = -1;
  for (let i = 0; i < count; i++) {
    const at = Number(view.getBigUint64(map + 5 + 8 * i, true));
    if (at < 9 || at >= map || at <= last)
      throw new Error("the revision offsets are not ascending inside the account");
    if (i === 0 && at !== 9) throw new Error("the first revision does not start at byte 9");
    last = at;
  }
  return count - 1;
}

/** Where `cc_buyback`'s policy keeps the account that receives the rent of a closed token account. */
export const POLICY_RENT_DESTINATION_OFFSET = 1_676;
export const POLICY_LENGTH = 1_932;

/** The rent destination in a `cc_buyback` policy account's data; `settle_pnft` closes the emptied token account to it. */
export function policyRentDestination(policyData: Uint8Array): Address {
  if (policyData.length !== POLICY_LENGTH) throw new Error("not a cc_buyback policy account: wrong length");
  return getAddressDecoder().decode(
    policyData.subarray(POLICY_RENT_DESTINATION_OFFSET, POLICY_RENT_DESTINATION_OFFSET + 32),
  );
}

// ------------------------------------------------------------------------------------------------ instructions

/**
 * `deposit_pnft`: the Player signs, pays for the transfer and the Loan, and the pNFT moves into the Custody. `ruleSet` is
 * the rule set the pNFT's Metadata names right now (`null` when it names none); the program refuses any other account.
 */
export async function getDepositPnftInstructions(input: {
  player: TransactionSigner;
  card: Address;
  ruleSet: Address | null;
  computeUnitLimit?: number;
}): Promise<Instruction[]> {
  const a = await findPnftAddresses({ card: input.card, player: input.player.address });
  const deposit = await getDepositPnftInstructionAsync({
    player: input.player,
    card: input.card,
    metadata: a.metadata,
    edition: a.edition,
    playerToken: a.playerToken,
    playerRecord: a.playerRecord,
    custodyToken: a.custodyToken,
    custodyRecord: a.custodyRecord,
    ruleSet: input.ruleSet ?? undefined,
  });
  return [
    getSetComputeUnitLimitInstruction({ units: input.computeUnitLimit ?? PNFT_DEPOSIT_COMPUTE_UNIT_LIMIT }),
    deposit,
  ];
}

/** `draw_pnft`: as `getDrawInstructions`, with the pNFT's Metadata and the Custody's token account instead of a collection. */
export async function getDrawPnftInstructions(input: {
  player: TransactionSigner;
  attestor: TransactionSigner;
  card: Address;
  ccPolicy: Address;
  usdcMint: Address;
  playerToken: Address;
  expectedLoanNumber: bigint;
  termsVersion: number;
  maxFee: bigint;
  minDeadline: bigint;
  principal: bigint;
  quote: CollectorCryptQuote;
  windowEnd: bigint;
  computeUnitLimit?: number;
}): Promise<Instruction[]> {
  if (input.termsVersion === undefined || input.maxFee === undefined || input.minDeadline === undefined) {
    throw new Error(
      "termsVersion, maxFee and minDeadline are required: the Player must have accepted the terms",
    );
  }
  const { quote } = input;
  assertPnftSettleMemo(quote.memo);
  const a = await findPnftAddresses({ card: input.card, player: input.player.address });
  const draw = await getDrawPnftInstructionAsync({
    player: input.player,
    attestor: input.attestor,
    card: input.card,
    metadata: a.metadata,
    custodyToken: a.custodyToken,
    custodyRecord: a.custodyRecord,
    ccPolicy: input.ccPolicy,
    usdcMint: input.usdcMint,
    poolToken: await findPoolTokenAddress(input.usdcMint),
    playerToken: input.playerToken,
    claimToken: await findClaimTokenAddress(input.player.address, input.usdcMint),
    expectedLoanNumber: input.expectedLoanNumber,
    termsVersion: input.termsVersion,
    maxFee: input.maxFee,
    minDeadline: input.minDeadline,
    principal: input.principal,
    quote: {
      price: BigInt(quote.price),
      expiresAt: BigInt(quote.expiresAt),
      quoteId: BigInt(quote.quoteId),
      destinationOwner: address(quote.destinationOwner),
      memo: quote.memo,
    },
    windowEnd: input.windowEnd,
    ed25519IxIndex: 1,
  });
  return [
    getSetComputeUnitLimitInstruction({ units: input.computeUnitLimit ?? PNFT_DRAW_COMPUTE_UNIT_LIMIT }),
    getVerificationInstruction(quote),
    draw,
  ];
}

/**
 * `reclaim_pnft`: the Player signs and repays (for a drawn Loan) and gets the pNFT back. `payer` is a plain wallet that
 * signs, pays for the Player's new TokenRecord and receives the Custody's TokenRecord and the emptied token account's
 * rent; the Player or anyone they bring. A Loan that was never drawn needs no USDC accounts and no Config.
 */
export async function getReclaimPnftInstructions(input: {
  player: TransactionSigner;
  payer: TransactionSigner;
  card: Address;
  ruleSet: Address | null;
  expectedLoanNumber: bigint;
  /** Set for a drawn Loan: the USDC mint, and the Player's USDC account that holds the debt. */
  repay?: { usdcMint: Address; playerUsdc: Address };
  computeUnitLimit?: number;
}): Promise<Instruction[]> {
  const a = await findPnftAddresses({ card: input.card, player: input.player.address });
  const common = {
    player: input.player,
    payer: input.payer,
    card: input.card,
    metadata: a.metadata,
    edition: a.edition,
    custodyToken: a.custodyToken,
    custodyRecord: a.custodyRecord,
    playerToken: a.playerToken,
    playerRecord: a.playerRecord,
    ruleSet: input.ruleSet ?? undefined,
    expectedLoanNumber: input.expectedLoanNumber,
  };
  let reclaim: Awaited<ReturnType<typeof getReclaimPnftInstructionAsync>>;
  if (input.repay) {
    const [config] = await findConfigPda();
    reclaim = await getReclaimPnftInstructionAsync({
      ...common,
      config,
      poolToken: await findPoolTokenAddress(input.repay.usdcMint),
      playerUsdc: input.repay.playerUsdc,
      usdcMint: input.repay.usdcMint,
    });
  } else {
    // The program's own address in the Config's slot means "not passed"; a transaction cannot carry it as writable.
    const instruction = await getReclaimPnftInstructionAsync({
      ...common,
      config: CARD_MARGIN_PROGRAM_ADDRESS,
    });
    reclaim = {
      ...instruction,
      accounts: instruction.accounts.map((meta) =>
        meta.address === CARD_MARGIN_PROGRAM_ADDRESS ? { ...meta, role: AccountRole.READONLY } : meta,
      ),
    } as typeof instruction;
  }
  return [
    getSetComputeUnitLimitInstruction({ units: input.computeUnitLimit ?? PNFT_RECLAIM_COMPUTE_UNIT_LIMIT }),
    reclaim,
  ];
}

/**
 * `settle_pnft`: compute budget, Collector Crypt's Ed25519 verification of the Quote, and the Settle, which makes the three
 * direct children `TransferV1`, SPL `CloseAccount` (to `rentDestination`, the key at bytes 1676..1708 of the policy) and
 * `authorize_and_pay`. `caller` signs; `payer` signs, pays for the receipt account, the destination's token account and
 * TokenRecord, and receives what closes (the receipt account's rent, the Custody's TokenRecord). `payer` must be the
 * `caller` unless the caller is the Loan's own Player. The Quote's memo is at most `PNFT_SETTLE_MEMO_MAX_LEN` bytes: a
 * longer one throws here, before anything is signed.
 */
export async function getSettlePnftInstructions(input: {
  caller: TransactionSigner;
  payer: TransactionSigner;
  player: Address;
  card: Address;
  ruleSet: Address | null;
  ccPolicy: Address;
  /** `policyRentDestination` of the policy account's current data. */
  rentDestination: Address;
  usdcMint: Address;
  expectedLoanNumber: bigint;
  /** Required when the caller is the Loan's Player: a USDC account of the Player. Ignored otherwise. */
  playerDestination?: Address;
  quote: CollectorCryptSettleQuote;
  computeUnitLimit?: number;
}): Promise<Instruction[]> {
  const { quote } = input;
  assertPnftSettleMemo(quote.memo);
  const a = await findPnftAddresses({ card: input.card, player: input.player });
  const destinationOwner = address(quote.destinationOwner);
  const destination = await holding(destinationOwner, input.card);
  const [receipt] = await findAssociatedTokenPda({
    owner: a.custody,
    tokenProgram: TOKEN_PROGRAM_ADDRESS,
    mint: input.usdcMint,
  });
  const settle = await getSettlePnftInstructionAsync({
    caller: input.caller,
    payer: input.payer,
    player: input.player,
    card: input.card,
    metadata: a.metadata,
    edition: a.edition,
    custodyToken: a.custodyToken,
    custodyRecord: a.custodyRecord,
    destinationOwner,
    destinationToken: destination.token,
    destinationRecord: destination.record,
    ruleSet: input.ruleSet ?? undefined,
    rentDestination: input.rentDestination,
    receipt,
    poolToken: await findPoolTokenAddress(input.usdcMint),
    playerDestination: input.caller.address === input.player ? input.playerDestination : undefined,
    claimToken: await findClaimTokenAddress(input.player, input.usdcMint),
    usdcMint: input.usdcMint,
    ccPolicy: input.ccPolicy,
    treasuryToken: address(quote.treasury),
    quoteMarker: address(quote.quoteMarker),
    rentVault: address(quote.rentVault),
    ccProgram: CC_BUYBACK_PROGRAM,
    expectedLoanNumber: input.expectedLoanNumber,
    quote: {
      price: BigInt(quote.price),
      expiresAt: BigInt(quote.expiresAt),
      quoteId: BigInt(quote.quoteId),
      destinationOwner,
      memo: quote.memo,
    },
  });
  return [
    getSetComputeUnitLimitInstruction({ units: input.computeUnitLimit ?? PNFT_SETTLE_COMPUTE_UNIT_LIMIT }),
    getVerificationInstruction(quote),
    settle,
  ];
}

/**
 * `forfeit_pnft`: anyone, from `forfeitStart` on. The pNFT goes to the Treasury's token account, created by the caller when
 * absent; the caller signs, pays for it and receives the Custody's emptied token account and TokenRecord. A stranger needs
 * some SOL up front to forfeit.
 */
export async function getForfeitPnftInstructions(input: {
  caller: TransactionSigner;
  player: Address;
  card: Address;
  treasury: Address;
  ruleSet: Address | null;
  usdcMint: Address;
  expectedLoanNumber: bigint;
  computeUnitLimit?: number;
}): Promise<Instruction[]> {
  const a = await findPnftAddresses({ card: input.card, player: input.player });
  const treasury = await holding(input.treasury, input.card);
  const [receipt] = await findAssociatedTokenPda({
    owner: a.custody,
    tokenProgram: TOKEN_PROGRAM_ADDRESS,
    mint: input.usdcMint,
  });
  const forfeit = await getForfeitPnftInstructionAsync({
    caller: input.caller,
    player: input.player,
    card: input.card,
    metadata: a.metadata,
    edition: a.edition,
    custodyToken: a.custodyToken,
    custodyRecord: a.custodyRecord,
    treasury: input.treasury,
    treasuryToken: treasury.token,
    treasuryRecord: treasury.record,
    ruleSet: input.ruleSet ?? undefined,
    receipt,
    claimToken: await findClaimTokenAddress(input.player, input.usdcMint),
    usdcMint: input.usdcMint,
    expectedLoanNumber: input.expectedLoanNumber,
  });
  return [
    getSetComputeUnitLimitInstruction({ units: input.computeUnitLimit ?? PNFT_FORFEIT_COMPUTE_UNIT_LIMIT }),
    forfeit,
  ];
}

// ------------------------------------------------------------------------------------------------ lookup table

/**
 * The addresses of our own lookup table for the pNFT transactions: Collector Crypt's table's entries for the cluster (their
 * table has a live authority, so we keep a copy instead of loading theirs) plus ours. Create it with
 * `getCreateLookupTableInstructions`; a Loan stores no table address, so it can be rebuilt at any time.
 */
export async function getPnftLookupTableAddresses(input: {
  /** The entries of Collector Crypt's lookup table for this cluster (12 on devnet). */
  collectorCryptEntries: Address[];
  usdcMint: Address;
  rentVault: Address;
  programAddress?: Address;
}): Promise<Address[]> {
  const programAddress = input.programAddress ?? CARD_MARGIN_PROGRAM_ADDRESS;
  const [[config], [poolAuthority]] = await Promise.all([
    findConfigPda({ programAddress }),
    findPoolAuthorityPda({ programAddress }),
  ]);
  const ours: Address[] = [
    programAddress,
    config,
    poolAuthority,
    await findPoolTokenAddress(input.usdcMint, programAddress),
    input.rentVault,
    address("MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr"),
  ];
  const unique: Address[] = [];
  for (const entry of [...input.collectorCryptEntries, ...ours]) {
    if (!unique.includes(entry)) unique.push(entry);
  }
  return unique;
}
