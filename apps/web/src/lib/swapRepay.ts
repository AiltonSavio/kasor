import { address, type Instruction } from "@solana/kit";
import { COMPUTE_BUDGET, type SwapInstructions, type SwapQuote, SwapRefused } from "./tokenSwap";
import { TransactionTooLarge } from "./txs";

const BUDGET_PROGRAM = address(COMPUTE_BUDGET);
/** The most compute units a transaction may use. */
const MAX_UNITS = 1_400_000;
export const REPAY_UNITS_WITHOUT_LIMIT = 150_000;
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
