// What the Attestor reads of a legacy Card (a Metaplex Token Metadata `NonFungible` of Collector Crypt's collection, an SPL
// Token mint with no TokenRecord) from the chain. The program decodes these accounts itself and refuses the unusual ones; this
// reader exists so the Attestor says no in plain words before it signs. It is not the pNFT reader with less in it: there is no
// rule set and no TokenRecord, and a frozen token account is the one sign that Token Metadata changed the Card in Custody.
import {
  COLLECTOR_CRYPT_PNFT_COLLECTION,
  decodePnftMetadata,
  isCollectorCryptLegacyCard,
  TOKEN_METADATA_PROGRAM_ADDRESS,
  TOKEN_STANDARD_NON_FUNGIBLE,
} from "@card-margin/sdk";
import type { Address } from "@solana/kit";
import { TOKEN_PROGRAM_ADDRESS } from "@solana-program/token";
import type { RawAccount } from "./chain";
import { decodeTokenAccount } from "./pnft-asset";

/**
 * What Collector Crypt's Quote API calls a legacy Card in its `standard` field. Its winners feed names these Cards `nft`, so
 * this is what a Quote for one is expected to say. UNVERIFIED against the live API: no Quote for a legacy Card held by a
 * program address has been seen yet (ticket 116's switch-on condition). The field is not covered by the Quote's signature,
 * so it is only a sanity check; change it here when a real Quote shows another word.
 */
export const QUOTE_STANDARD_LEGACY = "nft";

/** The SPL Token account state byte of an initialized account is 1, of a frozen one 2. */
const STATE_OFFSET = 108;
const STATE_INITIALIZED = 1;
const STATE_FROZEN = 2;

/** Why a legacy NFT is not a Card the Attestor lends against. */
export type LegacyProblem =
  | "metadata-unreadable"
  | "not-a-legacy-nft"
  | "not-collector-crypts"
  | "not-in-custody"
  | "frozen"
  | "encumbered";

export type LegacyRead = { ok: true } | { ok: false; problem: LegacyProblem; detail: string };

const problem = (kind: LegacyProblem, detail: string): LegacyRead => ({ ok: false, problem: kind, detail });

/**
 * What the Metadata says, judged for a Card Collector Crypt sells back: token standard exactly `NonFungible`, no programmable
 * configuration, no collection details, in Collector Crypt's verified collection. The program applies the same test at
 * Deposit and Draw, and also checks the mint and the MasterEdition.
 */
export function readLegacyMetadata(card: Address, metadata: RawAccount | null): LegacyRead {
  if (!metadata || metadata.owner !== TOKEN_METADATA_PROGRAM_ADDRESS)
    return problem("metadata-unreadable", "the Card has no Token Metadata account");
  const facts = decodePnftMetadata(metadata.data);
  if (!facts || facts.mint !== card) return problem("metadata-unreadable", "the Metadata could not be read");
  if (isCollectorCryptLegacyCard(facts)) return { ok: true };
  if (
    facts.tokenStandard !== TOKEN_STANDARD_NON_FUNGIBLE ||
    facts.hasProgrammableConfig ||
    facts.hasCollectionDetails
  )
    return problem("not-a-legacy-nft", "the Card is not a plain NonFungible Token Metadata NFT");
  return problem(
    "not-collector-crypts",
    `the Card is not in Collector Crypt's verified collection ${COLLECTOR_CRYPT_PNFT_COLLECTION}`,
  );
}

/**
 * The holder keeps the Card cleanly: its associated token account holds exactly one of this mint, is initialized and not
 * frozen, and has no delegate and no close authority. A frozen account is reported on its own, as it is what a change by
 * Token Metadata would look like and the program refuses it with `LegacyCardFrozen`.
 */
export function readLegacyHolding(input: {
  card: Address;
  holder: Address;
  expectedAddress: Address;
  token: RawAccount | null;
}): LegacyRead {
  const { card, holder } = input;
  const account =
    input.token &&
    input.token.address === input.expectedAddress &&
    input.token.owner === TOKEN_PROGRAM_ADDRESS
      ? input.token
      : null;
  const facts = account ? decodeTokenAccount(account.data) : null;
  if (!account || !facts || facts.mint !== card || facts.owner !== holder || facts.amount !== 1n)
    return problem("not-in-custody", "the holder's token account does not hold the Card");
  const state = account.data[STATE_OFFSET];
  if (state === STATE_FROZEN) return problem("frozen", "the holder's token account is frozen");
  if (state !== STATE_INITIALIZED)
    return problem("not-in-custody", "the holder's token account is not initialized");
  if (facts.hasDelegate || facts.hasCloseAuthority)
    return problem("encumbered", "the holder's token account has a delegate or a close authority");
  return { ok: true };
}
