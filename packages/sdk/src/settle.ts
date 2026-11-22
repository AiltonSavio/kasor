import { type Address, address, type Instruction, type TransactionSigner } from "@solana/kit";
import { getSetComputeUnitLimitInstruction } from "@solana-program/compute-budget";
import { findAssociatedTokenPda, TOKEN_PROGRAM_ADDRESS } from "@solana-program/token";
import { type CollectorCryptSettleQuote, getVerificationInstruction } from "./draw";
import { getSettleInstructionAsync } from "./generated";
import { findCardMarginPda, findPoolTokenAddress } from "./pool";

const CC_BUYBACK_PROGRAM = "CcBuyM7sDhedBGLZxivBvgZVdqzrQAG66KYHgnTTEpLF";

/** What a Settle uses with room to spare: the program measured about 210,000 in tests. */
export const SETTLE_COMPUTE_UNIT_LIMIT = 400_000;

/**
 * The instructions of a Settle transaction: compute budget, Collector Crypt's Ed25519 verification of a fresh
 * Quote that names the Card's Custody, and `settle`. `caller` signs and pays for any USDC account the Settle
 * creates; the Loan's Player may Settle at any time, anyone else from the Deadline on.
 */
export async function getSettleInstructions(input: {
  caller: TransactionSigner;
  player: Address;
  card: Address;
  collection: Address;
  ccPolicy: Address;
  usdcMint: Address;
  quote: CollectorCryptSettleQuote;
  computeUnitLimit?: number;
}): Promise<Instruction[]> {
  const { quote } = input;
  const [custody] = await findCardMarginPda("custody", input.card);
  const ata = async (owner: Address) => {
    const [account] = await findAssociatedTokenPda({
      owner,
      tokenProgram: TOKEN_PROGRAM_ADDRESS,
      mint: input.usdcMint,
    });
    return account;
  };
  const settle = await getSettleInstructionAsync({
    caller: input.caller,
    player: input.player,
    card: input.card,
    collection: input.collection,
    custodyToken: await ata(custody),
    poolToken: await findPoolTokenAddress(input.usdcMint),
    playerToken: await ata(input.player),
    usdcMint: input.usdcMint,
    ccPolicy: input.ccPolicy,
    destinationOwner: address(quote.destinationOwner),
    treasuryToken: address(quote.treasury),
    ccProgram: address(CC_BUYBACK_PROGRAM),
    quoteMarker: address(quote.quoteMarker),
    rentVault: address(quote.rentVault),
    quote: {
      price: BigInt(quote.price),
      expiresAt: BigInt(quote.expiresAt),
      quoteId: BigInt(quote.quoteId),
      destinationOwner: address(quote.destinationOwner),
      memo: quote.memo,
    },
  });
  return [
    getSetComputeUnitLimitInstruction({ units: input.computeUnitLimit ?? SETTLE_COMPUTE_UNIT_LIMIT }),
    getVerificationInstruction(quote),
    settle,
  ];
}
