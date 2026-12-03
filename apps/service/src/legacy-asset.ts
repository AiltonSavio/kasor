import {
  COLLECTOR_CRYPT_PNFT_COLLECTION,
  decodePnftMetadata,
  isCollectorCryptLegacyCard,
  quoteStandardName,
  TOKEN_METADATA_PROGRAM_ADDRESS,
  TOKEN_STANDARD_NON_FUNGIBLE,
} from "@kasor/sdk";
import type { Address } from "@solana/kit";
import { TOKEN_PROGRAM_ADDRESS } from "@solana-program/token";
import type { RawAccount } from "./chain";
import { decodeTokenAccount } from "./pnft-asset";

export const QUOTE_STANDARD_LEGACY = quoteStandardName("legacy");

const STATE_OFFSET = 108;
const STATE_INITIALIZED = 1;
const STATE_FROZEN = 2;

export type LegacyProblem =
  | "metadata-unreadable"
  | "not-a-legacy-nft"
  | "not-collector-crypts"
  | "not-in-custody"
  | "frozen"
  | "encumbered";

export type LegacyRead = { ok: true } | { ok: false; problem: LegacyProblem; detail: string };

const problem = (kind: LegacyProblem, detail: string): LegacyRead => ({ ok: false, problem: kind, detail });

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
