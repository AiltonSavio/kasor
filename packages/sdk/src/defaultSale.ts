import type { Address, TransactionSigner } from "@solana/kit";
import { findAssociatedTokenPda, TOKEN_PROGRAM_ADDRESS } from "@solana-program/token";
import { getBuyDefaultedInstructionAsync } from "./generated";
import { findCardMarginPda, findClaimTokenAddress, findPoolTokenAddress } from "./pool";

/** The constants of terms version 2; changing one means version 3. */
export const STANDARD_WINDOW_SECS = 259_200n;
export const GRACE_SECS = 604_800n;
export const SALE_HALVING_SECS = 172_800n;

/** When the Default Sale opens: the Grace Period after the later of the window end and 72 hours after the Draw. */
export function defaultSaleStart(windowEnd: bigint, drawnAt: bigint): bigint {
  const standardEnd = drawnAt + STANDARD_WINDOW_SECS;
  return (windowEnd > standardEnd ? windowEnd : standardEnd) + GRACE_SECS;
}

/**
 * The Sale Price `elapsed` seconds after the sale opened: four times the Floor, halving every two days in a straight
 * line between halvings, never below the debt. The same arithmetic as the program, rounding included.
 */
export function salePrice(floor: bigint, debt: bigint, elapsed: bigint): bigint {
  const t = elapsed > 0n ? elapsed : 0n;
  const start = 4n * floor;
  const steps = t / SALE_HALVING_SECS;
  const into = t % SALE_HALVING_SECS;
  const at = (n: bigint) => (n >= 128n ? 0n : start >> n);
  const [from, to] = [at(steps), at(steps + 1n)];
  const price = from - ((from - to) * into) / SALE_HALVING_SECS;
  return price > debt ? price : debt;
}

/**
 * `buy_defaulted`: the buyer pays the Sale Price from `buyerToken` (a USDC account the buyer owns), the debt to the
 * Pool and the rest to the Player's Claim account, and receives the Card. `maxPrice` bounds what the buyer accepts.
 */
export async function getDefaultSaleBuyInstruction(input: {
  buyer: TransactionSigner;
  player: Address;
  card: Address;
  collection: Address;
  usdcMint: Address;
  buyerToken: Address;
  expectedLoanNumber: bigint;
  maxPrice: bigint;
}) {
  const [custody] = await findCardMarginPda("custody", input.card);
  const [custodyToken] = await findAssociatedTokenPda({
    owner: custody,
    tokenProgram: TOKEN_PROGRAM_ADDRESS,
    mint: input.usdcMint,
  });
  return getBuyDefaultedInstructionAsync({
    buyer: input.buyer,
    player: input.player,
    card: input.card,
    collection: input.collection,
    buyerToken: input.buyerToken,
    poolToken: await findPoolTokenAddress(input.usdcMint),
    claimToken: await findClaimTokenAddress(input.player, input.usdcMint),
    custodyToken,
    usdcMint: input.usdcMint,
    expectedLoanNumber: input.expectedLoanNumber,
    maxPrice: input.maxPrice,
  });
}
