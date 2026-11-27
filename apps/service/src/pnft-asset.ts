// What the Attestor and the Bot read of a programmable NFT (a Metaplex Token Metadata `ProgrammableNonFungible`) from the
// chain. The program decodes these accounts itself and refuses the unusual ones; this reader exists so the Attestor says
// no in plain words before it signs, and so the Bot passes the accounts the exit instructions need.
import {
  AUTH_RULES_PROGRAM_ADDRESS,
  COLLECTOR_CRYPT_PNFT_COLLECTION,
  decodePnftMetadata,
  FOUNDATION_RULE_SET_ADDRESS,
  findPnftEditionAddress,
  findPnftMetadataAddress,
  findPnftTokenAddress,
  findTokenRecordAddress,
  latestRuleSetRevision,
  TOKEN_METADATA_PROGRAM_ADDRESS,
  TOKEN_STANDARD_PROGRAMMABLE_NFT,
} from "@card-margin/sdk";
import { type Address, getAddressDecoder } from "@solana/kit";
import { TOKEN_PROGRAM_ADDRESS } from "@solana-program/token";
import type { RawAccount } from "./chain";

const KEY_TOKEN_RECORD = 11;
const TOKEN_RECORD_LEN = 80;
const TOKEN_RECORD_LEN_WITHOUT_LOCKED_TRANSFER = 47;
const TOKEN_ACCOUNT_LEN = 165;

/** What a TokenRecord says: `state` is 0 unlocked, 1 locked, 2 listed. */
export interface TokenRecordFacts {
  state: number;
  delegate: Address | null;
  lockedTransfer: Address | null;
  /** The delegate's role (0 to 6), present even when no delegate address is: Metaplex lets a `Sale` role block a holder's transfer. */
  delegateRole: number | null;
}

/**
 * Decodes a TokenRecord, which exists in an 80-byte form and a 47-byte form without the locked-transfer field, with its
 * optional revision before its optional delegate. `null` for any other length, key or tag: nothing is read at a fixed
 * offset. Mirrors the program's `decode_token_record`.
 */
export function decodeTokenRecord(data: Uint8Array): TokenRecordFacts | null {
  if (data.length !== TOKEN_RECORD_LEN && data.length !== TOKEN_RECORD_LEN_WITHOUT_LOCKED_TRANSFER)
    return null;
  if (data[0] !== KEY_TOKEN_RECORD) return null;
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  let at = 3;
  const state = data[2] as number;
  if (state > 2) return null;
  const flag = (): boolean | null => {
    const byte = data[at++];
    return byte === 0 ? false : byte === 1 ? true : null;
  };
  const revision = flag();
  if (revision === null) return null;
  if (revision) {
    view.getBigUint64(at, true);
    at += 8;
  }
  const hasDelegate = flag();
  if (hasDelegate === null) return null;
  let delegate: Address | null = null;
  if (hasDelegate) {
    delegate = getAddressDecoder().decode(data, at);
    at += 32;
  }
  const hasRole = flag();
  if (hasRole === null) return null;
  let delegateRole: number | null = null;
  if (hasRole) {
    delegateRole = data[at++] as number;
    if (delegateRole > 6) return null;
  }
  let lockedTransfer: Address | null = null;
  if (data.length === TOKEN_RECORD_LEN) {
    const hasLocked = flag();
    if (hasLocked === null) return null;
    if (hasLocked) lockedTransfer = getAddressDecoder().decode(data, at);
  }
  return { state, delegate, lockedTransfer, delegateRole };
}

/** What a classic SPL token account says that matters here. */
export interface TokenAccountFacts {
  mint: Address;
  owner: Address;
  amount: bigint;
  hasDelegate: boolean;
  hasCloseAuthority: boolean;
}

/** An SPL token account's mint, owner, amount and whether it has a delegate or a close authority; `null` if it is none. */
export function decodeTokenAccount(data: Uint8Array): TokenAccountFacts | null {
  if (data.length !== TOKEN_ACCOUNT_LEN) return null;
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const option = (at: number): boolean | null => {
    const tag = view.getUint32(at, true);
    return tag === 0 ? false : tag === 1 ? true : null;
  };
  const hasDelegate = option(72);
  const hasCloseAuthority = option(129);
  if (hasDelegate === null || hasCloseAuthority === null) return null;
  const decoder = getAddressDecoder();
  return {
    mint: decoder.decode(data, 0),
    owner: decoder.decode(data, 32),
    amount: view.getBigUint64(64, true),
    hasDelegate,
    hasCloseAuthority,
  };
}

/** Why a pNFT is not a Card the Attestor lends against. */
export type PnftProblem =
  | "metadata-unreadable"
  | "not-a-pnft"
  | "not-collector-crypts"
  | "rule-set-not-allowed"
  | "rule-set-revision-unreviewed"
  | "not-in-custody"
  | "encumbered";

export type PnftRead =
  | { ok: true; ruleSet: Address | null }
  | {
      ok: false;
      problem: PnftProblem;
      detail: string /** For a revision that is not the reviewed one: the number found. */;
      latest?: number;
    };

const problem = (kind: PnftProblem, detail: string): PnftRead => ({ ok: false, problem: kind, detail });

/** The accounts of a pNFT the checks read, by the address the program derives for each. */
export interface PnftAccounts {
  metadata: RawAccount | null;
  /** The rule set the Metadata names, when it names one; read after the Metadata. */
  ruleSet: RawAccount | null;
}

/**
 * What the Metadata says, judged for a Card Collector Crypt sells back: a programmable NFT of Collector Crypt's verified
 * collection that names no rule set or the Metaplex Foundation one. The program applies the same test at Deposit and Draw.
 */
export function readPnftMetadata(card: Address, metadata: RawAccount | null): PnftRead {
  if (!metadata || metadata.owner !== TOKEN_METADATA_PROGRAM_ADDRESS)
    return problem("metadata-unreadable", "the Card has no Token Metadata account");
  const facts = decodePnftMetadata(metadata.data);
  if (!facts || facts.mint !== card) return problem("metadata-unreadable", "the Metadata could not be read");
  if (facts.tokenStandard !== TOKEN_STANDARD_PROGRAMMABLE_NFT)
    return problem("not-a-pnft", "the Card is not a programmable NFT");
  if (!facts.collection?.verified || facts.collection.key !== COLLECTOR_CRYPT_PNFT_COLLECTION)
    return problem("not-collector-crypts", "the Card is not in Collector Crypt's verified pNFT collection");
  if (facts.ruleSet !== null && facts.ruleSet !== FOUNDATION_RULE_SET_ADDRESS)
    return problem("rule-set-not-allowed", `the Card names the rule set ${facts.ruleSet}`);
  return { ok: true, ruleSet: facts.ruleSet };
}

/**
 * Whether the rule set the Card names has the revision we reviewed: a new revision could make a Card in our Custody
 * impossible to move (an old revision did, on mainnet), so a Card is lent against only while the latest revision is the one
 * we looked at. A Card that names no rule set has nothing to compare.
 */
export function checkRuleSetRevision(
  ruleSet: Address | null,
  account: RawAccount | null,
  reviewed: number,
): PnftRead {
  if (ruleSet === null) return { ok: true, ruleSet };
  if (!account || account.address !== ruleSet || account.owner !== AUTH_RULES_PROGRAM_ADDRESS) {
    return problem("rule-set-revision-unreviewed", "the rule set account could not be read");
  }
  let latest: number;
  try {
    latest = latestRuleSetRevision(account.data);
  } catch (error) {
    return problem(
      "rule-set-revision-unreviewed",
      `the rule set's revisions could not be read: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
  if (latest !== reviewed)
    return {
      ...problem(
        "rule-set-revision-unreviewed",
        `the rule set's latest revision is ${latest}, the one reviewed is ${reviewed}`,
      ),
      latest,
    } as PnftRead;
  return { ok: true, ruleSet };
}

/** The addresses the Custody's holding of a pNFT is read at. */
export async function custodyHolding(custody: Address, card: Address) {
  const token = await findPnftTokenAddress(custody, card);
  return { token, record: await findTokenRecordAddress(card, token) };
}

/**
 * The Custody holds the pNFT cleanly: its associated token account holds exactly one of this mint with no SPL delegate
 * and no close authority, and its TokenRecord is unlocked with no delegate and no locked transfer. A pNFT that is not
 * clean could not leave the Custody, so no Loan is signed against it.
 */
export async function readCustodyHolding(input: {
  card: Address;
  custody: Address;
  token: RawAccount | null;
  record: RawAccount | null;
}): Promise<PnftRead> {
  const { card, custody } = input;
  const holding = await custodyHolding(custody, card);
  const token =
    input.token && input.token.address === holding.token && input.token.owner === TOKEN_PROGRAM_ADDRESS
      ? decodeTokenAccount(input.token.data)
      : null;
  if (!token || token.mint !== card || token.owner !== custody || token.amount !== 1n)
    return problem("not-in-custody", "the Custody's token account does not hold the Card");
  if (token.hasDelegate || token.hasCloseAuthority)
    return problem("encumbered", "the Custody's token account has a delegate or a close authority");
  const record =
    input.record &&
    input.record.address === holding.record &&
    input.record.owner === TOKEN_METADATA_PROGRAM_ADDRESS
      ? decodeTokenRecord(input.record.data)
      : null;
  if (!record) return problem("encumbered", "the Custody's TokenRecord could not be read");
  if (
    record.state !== 0 ||
    record.delegate !== null ||
    record.delegateRole !== null ||
    record.lockedTransfer !== null
  )
    return problem(
      "encumbered",
      "the Custody's TokenRecord is locked, delegated, has a delegate role or is locked for transfer",
    );
  return { ok: true, ruleSet: null };
}

/** The Metadata and edition addresses of a pNFT, re-exported with the other derivations the service needs. */
export { findPnftEditionAddress, findPnftMetadataAddress };
