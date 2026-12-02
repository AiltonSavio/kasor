import { address, type Instruction } from "@solana/kit";
import { COMPUTE_BUDGET, type SwapInstructions, type SwapQuote, SwapRefused } from "./tokenSwap";
import { TransactionTooLarge } from "./txs";

/**
 * Repay with a token the Player holds (ticket 113): Jupiter's swap into USDC, then the Repay, in one transaction and one
 * approval. Either both happen or neither does. Ticket 110 measured it: 795 to 1,182 bytes with the route capped, 1,308 (too
 * large) uncapped, so the route is capped and the transaction measured before the wallet is asked.
 */

const BUDGET_PROGRAM = address(COMPUTE_BUDGET);
/** The most compute units a transaction may use. */
const MAX_UNITS = 1_400_000;
/**
 * Units allowed for a Repay that sets no limit of its own (a Core Card's: about 64,000 measured by ticket 110 on a mainnet
 * fork, with Metaplex Core's transfer). A pNFT or legacy Repay brings its own limit.
 */
export const REPAY_UNITS_WITHOUT_LIMIT = 150_000;
/** Route caps tried in turn, widest first: ticket 110 fitted every route it tried at 40, 30 or 24 accounts. */
export const SWAP_REPAY_CAPS = [40, 30, 24] as const;

const TOO_LARGE = "Its swap is too large to send with the Repay. Pick another token.";

/** SetComputeUnitLimit: tag 2, then the units as a little-endian u32. */
export function computeUnitLimit(units: number): Instruction {
  const data = new Uint8Array(5);
  data[0] = 2;
  new DataView(data.buffer).setUint32(1, units, true);
  return { programAddress: BUDGET_PROGRAM, accounts: [], data };
}

/** SetComputeUnitPrice: tag 3, then micro-lamports a unit as a little-endian u64. */
function computeUnitPrice(microLamports: bigint): Instruction {
  const data = new Uint8Array(9);
  data[0] = 3;
  new DataView(data.buffer).setBigUint64(1, microLamports, true);
  return { programAddress: BUDGET_PROGRAM, accounts: [], data };
}

const isBudget = (ix: Instruction) => ix.programAddress === BUDGET_PROGRAM;
const limitIn = (ix: Instruction): number | undefined =>
  isBudget(ix) && ix.data?.[0] === 2 && ix.data.length >= 5
    ? new DataView(ix.data.buffer, ix.data.byteOffset + 1, 4).getUint32(0, true)
    : undefined;

/**
 * The swap's and the Repay's instructions as one list with one compute budget: a transaction may hold one limit and one price.
 * The limit is the swap's measured units and the Repay's own limit (or an allowance when it sets none); the price is the swap's,
 * lowered so the priority fee for the whole transaction is the one Jupiter set for the swap alone (at most 0.001 SOL).
 */
export function mergeComputeBudget(swap: SwapInstructions, repay: Instruction[]): Instruction[] {
  const repayLimit = repay.map(limitIn).find((u) => u !== undefined) ?? REPAY_UNITS_WITHOUT_LIMIT;
  const units = Math.min(MAX_UNITS, swap.computeUnits + repayLimit);
  // Jupiter priced a unit so that its own units stay within the priority fee it was allowed; spread over the whole
  // transaction's units, the same fee in all, never more.
  const price = (swap.unitPrice * BigInt(swap.computeUnits)) / BigInt(units);
  return [
    computeUnitLimit(units),
    ...(price > 0n ? [computeUnitPrice(price)] : []),
    ...swap.instructions,
    ...repay.filter((ix) => !isBudget(ix)),
  ];
}

/**
 * The widest route whose swap fits in one transaction with the Repay: quoted at each cap in turn, built, kept when it fits.
 * `build` throws TransactionTooLarge when the transaction is over the limit. A token with no route at all says why; one whose
 * routes never fit says that.
 */
export async function fitSwapRepay(deps: {
  quote: (maxAccounts: number) => Promise<SwapQuote>;
  build: (quote: SwapQuote) => Promise<Uint8Array>;
}): Promise<{ quote: SwapQuote; bytes: Uint8Array }> {
  let tooLarge = false;
  for (const cap of SWAP_REPAY_CAPS) {
    let quote: SwapQuote;
    try {
      quote = await deps.quote(cap);
    } catch (error) {
      if (tooLarge) throw new SwapRefused(TOO_LARGE);
      throw error;
    }
    try {
      return { quote, bytes: await deps.build(quote) };
    } catch (error) {
      if (!(error instanceof TransactionTooLarge)) throw error;
      tooLarge = true;
    }
  }
  throw new SwapRefused(TOO_LARGE);
}
