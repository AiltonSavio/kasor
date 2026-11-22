import {
  type Address,
  address,
  getBase64Encoder,
  type Instruction,
  type TransactionSigner,
} from "@solana/kit";
import { getSetComputeUnitLimitInstruction } from "@solana-program/compute-budget";
import { getDrawInstructionAsync } from "./generated";
import { findClaimTokenAddress } from "./pool";

/** The terms version a Player accepts when drawing: Loans of this version have the Default Sale. */
export const TERMS_VERSION = 2;

/** What a Draw uses with some room: the program measured about 90,000 on devnet. */
export const DRAW_COMPUTE_UNIT_LIMIT = 200_000;

/** The `quote` object of Collector Crypt's `POST /api/buyback` response when the request names a `sellerProgram`. */
export interface CollectorCryptQuote {
  price: string;
  expiresAt: number;
  quoteId: string;
  destinationOwner: string;
  memo: string;
  ed25519Instruction: { programId: string; data: string };
}

/** The same response, read for `settle`, which passes more of its accounts on to `cc_buyback`. */
export interface CollectorCryptSettleQuote extends CollectorCryptQuote {
  treasury: string;
  quoteMarker: string;
  rentVault: string;
}

/**
 * The instructions of a Draw transaction, in order: compute budget, Collector Crypt's Ed25519 verification
 * taken from the Quote response, and `draw` pointing at it. `windowEnd` is the end of the Buyback Window in
 * unix seconds (`buybackExpiresAt`); the Attestor must sign the transaction. The Player pays the rent of their
 * Claim account the first time they draw.
 */
export function getVerificationInstruction(quote: CollectorCryptQuote): Instruction {
  return {
    programAddress: address(quote.ed25519Instruction.programId),
    data: new Uint8Array(getBase64Encoder().encode(quote.ed25519Instruction.data)),
  };
}

export async function getDrawInstructions(input: {
  player: TransactionSigner;
  attestor: TransactionSigner;
  card: Address;
  collection: Address;
  ccPolicy: Address;
  usdcMint: Address;
  poolToken: Address;
  playerToken: Address;
  /** The Loan number the Player saw; `draw` refuses a Loan with another number. */
  expectedLoanNumber: bigint;
  /**
   * The terms version the Player was shown and accepted; `draw` refuses any other. Required, with no default: a
   * caller that never showed the terms must not produce a Draw.
   */
  termsVersion: number;
  /** The largest fee the Player accepted, in USDC base units; `draw` refuses a higher fee. Required. */
  maxFee: bigint;
  /**
   * The earliest Deadline the Player accepted, in unix seconds; `draw` refuses a Draw whose Deadline would be earlier.
   * Required: the Deadline is the last term a change of the Config could move after the Player signed.
   */
  minDeadline: bigint;
  principal: bigint;
  quote: CollectorCryptQuote;
  windowEnd: bigint;
  computeUnitLimit?: number;
}): Promise<Instruction[]> {
  // TypeScript requires both, but a JavaScript caller can leave them out, and then no default may stand in for consent.
  if (input.termsVersion === undefined || input.maxFee === undefined || input.minDeadline === undefined) {
    throw new Error(
      "termsVersion, maxFee and minDeadline are required: the Player must have accepted the terms",
    );
  }
  const { quote } = input;
  const computeBudget = getSetComputeUnitLimitInstruction({
    units: input.computeUnitLimit ?? DRAW_COMPUTE_UNIT_LIMIT,
  });
  const verification = getVerificationInstruction(quote);
  const draw = await getDrawInstructionAsync({
    player: input.player,
    attestor: input.attestor,
    card: input.card,
    collection: input.collection,
    ccPolicy: input.ccPolicy,
    usdcMint: input.usdcMint,
    poolToken: input.poolToken,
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
  return [computeBudget, verification, draw];
}
