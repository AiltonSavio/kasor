import { AccountRole, type Address, address, getTransactionDecoder, type Instruction } from "@solana/kit";
import { fromBase64 } from "./chain";
import { NETWORKS } from "./config";

/**
 * A swap of a token the Player holds into the USDC they are short, through Jupiter's free Swap API (mainnet only, no key).
 * Kasor never signs or holds the token: Jupiter builds the transaction and the Player's wallet signs it alone.
 */
export const JUPITER_SWAP = "https://lite-api.jup.ag/swap/v1";
const USDC = NETWORKS.mainnet.usdcMint;

export const SWAP_RULES = {
  /** The most the price may move between the quote and the swap: 1%. */
  slippageBps: 100,
  /** An exact-in sale starts at the estimate and 3% more: the slip, fees and the price moving meanwhile (ticket 110). */
  headroomPct: 3n,
  /** A sale that moves the price more than 5% is refused: the Player would pay far above the token's price. */
  maxImpact: 0.05,
  /** Exact-in sales asked for, each larger, before giving up. */
  exactInTries: 3,
} as const;

/** Jupiter's answer to a request: its status and JSON body. */
export type JupiterGet = (url: string) => Promise<{ status: number; body: unknown }>;

export const jupiterGet: JupiterGet = async (url) => {
  const res = await fetch(url);
  return { status: res.status, body: await res.json().catch(() => ({})) };
};

/** No swap is offered, for a reason the Player reads. */
export class SwapRefused extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SwapRefused";
  }
}

export type SwapQuote = {
  mode: "ExactIn" | "ExactOut";
  /** The most of the token the swap can take, in its base units. */
  spendMax: bigint;
  /** The least USDC it pays, in base units: the gap, or more where Jupiter only sells exact-in. */
  receiveMin: bigint;
  /** How far the sale moves the price, as a fraction. */
  impact: number;
  /** Jupiter's quote, handed back to build the transaction. */
  raw: unknown;
};

type RawQuote = { inAmount: string; outAmount: string; otherAmountThreshold: string; priceImpactPct: string };
const isQuote = (b: unknown): b is RawQuote => {
  const q = b as Partial<RawQuote> | undefined;
  return (
    typeof q?.inAmount === "string" &&
    typeof q.outAmount === "string" &&
    typeof q.otherAmountThreshold === "string" &&
    typeof q.priceImpactPct === "string"
  );
};

const NOT_ENOUGH = "You don't hold enough of it to cover the gap.";
const NO_ROUTE = "No swap route can sell it for USDC right now.";
const BUSY = "The swap service is busy. Try again in a moment.";
/** Jupiter turned the request away (its rate limit, or down): that says nothing about a route. */
const turnedAway = (status: number) => status === 429 || status >= 500;

/**
 * A quote that pays at least `short` USDC for at most `spendable` of the token. Exact-out first (the gap to the unit); where
 * Jupiter has no exact-out route (two of five tokens in ticket 110), exact-in from `estimate` (CoinGecko's figure for the
 * gap) and 3% more, raised until the least it pays covers the gap.
 */
export async function quoteSwap(
  input: {
    inputMint: string;
    spendable: bigint;
    short: bigint;
    estimate: bigint;
    /** The most accounts the route may touch, so the swap leaves room for what follows it in one transaction. */
    maxAccounts?: number;
  },
  get: JupiterGet = jupiterGet,
): Promise<SwapQuote> {
  const ask = (mode: SwapQuote["mode"], amount: bigint) =>
    get(
      `${JUPITER_SWAP}/quote?inputMint=${input.inputMint}&outputMint=${USDC}&amount=${amount}` +
        `&swapMode=${mode}&slippageBps=${SWAP_RULES.slippageBps}` +
        (input.maxAccounts ? `&maxAccounts=${input.maxAccounts}` : ""),
    );
  const accept = (mode: SwapQuote["mode"], q: RawQuote): SwapQuote => {
    const impact = Number(q.priceImpactPct);
    if (impact > SWAP_RULES.maxImpact)
      throw new SwapRefused(
        `Selling this much would move its price ${(impact * 100).toFixed(1)}%: too much to pay with.`,
      );
    const quote =
      mode === "ExactOut"
        ? { spendMax: BigInt(q.otherAmountThreshold), receiveMin: BigInt(q.outAmount) }
        : { spendMax: BigInt(q.inAmount), receiveMin: BigInt(q.otherAmountThreshold) };
    if (quote.spendMax > input.spendable) throw new SwapRefused(NOT_ENOUGH);
    return { mode, ...quote, impact, raw: q };
  };

  const exact = await ask("ExactOut", input.short);
  if (exact.status === 200 && isQuote(exact.body)) return accept("ExactOut", exact.body);
  if (turnedAway(exact.status)) throw new SwapRefused(BUSY);
  if (input.estimate <= 0n) throw new SwapRefused(NO_ROUTE);

  let amount = (input.estimate * (100n + SWAP_RULES.headroomPct)) / 100n;
  for (let i = 0; i < SWAP_RULES.exactInTries; i++) {
    if (amount > input.spendable) throw new SwapRefused(NOT_ENOUGH);
    const answer = await ask("ExactIn", amount);
    if (turnedAway(answer.status)) throw new SwapRefused(BUSY);
    if (answer.status !== 200 || !isQuote(answer.body)) throw new SwapRefused(NO_ROUTE);
    const least = BigInt(answer.body.otherAmountThreshold);
    if (least >= input.short) return accept("ExactIn", answer.body);
    // Short by a fraction: sell that fraction more, and half a percent besides.
    amount = (amount * input.short * 1005n) / ((least > 0n ? least : 1n) * 1000n);
  }
  throw new SwapRefused(NO_ROUTE);
}

/** Jupiter's answer to a POST: its status and JSON body. */
export type JupiterPost = (url: string, body: unknown) => Promise<{ status: number; body: unknown }>;

export const jupiterPost: JupiterPost = async (url, body) => {
  const res = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  return { status: res.status, body: await res.json().catch(() => ({})) };
};

const NOT_BUILT = "The swap could not be built. Pick the token again for a fresh quote.";

/** The most priority fee the swap may add, in lamports (0.001 SOL), so it lands while the network is busy. */
const MAX_PRIORITY_LAMPORTS = 1_000_000;

/**
 * The swap's transaction, as Jupiter builds it for the quote, with the blockhash's last valid height. Refused unless the
 * Player pays its fee and is the only one who signs it: nothing else may be asked of the wallet.
 */
export async function swapTransaction(
  quote: SwapQuote,
  player: Address,
  post: JupiterPost = jupiterPost,
): Promise<{ transaction: Uint8Array; lastValidBlockHeight: bigint }> {
  const answer = await post(`${JUPITER_SWAP}/swap`, {
    quoteResponse: quote.raw,
    userPublicKey: player,
    wrapAndUnwrapSol: true,
    dynamicComputeUnitLimit: true,
    prioritizationFeeLamports: {
      priorityLevelWithMaxLamports: { maxLamports: MAX_PRIORITY_LAMPORTS, priorityLevel: "high" },
    },
  });
  const body = answer.body as { swapTransaction?: unknown; lastValidBlockHeight?: unknown } | undefined;
  if (
    answer.status !== 200 ||
    typeof body?.swapTransaction !== "string" ||
    typeof body.lastValidBlockHeight !== "number"
  )
    throw new SwapRefused(NOT_BUILT);
  const transaction = fromBase64(body.swapTransaction);
  let signers: string[];
  try {
    signers = Object.keys(getTransactionDecoder().decode(transaction).signatures);
  } catch {
    throw new SwapRefused(NOT_BUILT);
  }
  if (signers.length !== 1 || signers[0] !== player) throw new SwapRefused(NOT_BUILT);
  return { transaction, lastValidBlockHeight: BigInt(body.lastValidBlockHeight) };
}

/** The compute budget program: a transaction holds at most one unit limit and one unit price from it. */
export const COMPUTE_BUDGET = "ComputeBudget111111111111111111111111111111";

/** The swap as instructions to put in front of another instruction in one transaction (ticket 113: swap, then Repay). */
export type SwapInstructions = {
  /** Its instructions in order (setup, the swap, cleanup), without its compute budget. */
  instructions: Instruction[];
  /** The compute units Jupiter measured the swap at. */
  computeUnits: number;
  /** The priority price Jupiter set, in micro-lamports a unit (0 for none). */
  unitPrice: bigint;
  /** The lookup tables its accounts are compressed with; their contents are read from the chain, not from the answer. */
  tables: Address[];
};

type RawInstruction = {
  programId: string;
  accounts: { pubkey: string; isSigner: boolean; isWritable: boolean }[];
  data: string;
};

const toInstruction = (ix: RawInstruction): Instruction => ({
  programAddress: address(ix.programId),
  accounts: ix.accounts.map((a) => ({
    address: address(a.pubkey),
    role: a.isSigner
      ? a.isWritable
        ? AccountRole.WRITABLE_SIGNER
        : AccountRole.READONLY_SIGNER
      : a.isWritable
        ? AccountRole.WRITABLE
        : AccountRole.READONLY,
  })),
  data: fromBase64(ix.data),
});

/** The unit price a SetComputeUnitPrice instruction (tag 3, u64 little-endian) sets; undefined for another instruction. */
function unitPriceOf(ix: RawInstruction): bigint | undefined {
  const data = fromBase64(ix.data);
  if (data[0] !== 3 || data.length < 9) return undefined;
  return new DataView(data.buffer, data.byteOffset + 1, 8).getBigUint64(0, true);
}

/**
 * Jupiter's swap for the quote as instructions, built for `player`. Refused unless every account that must sign is the
 * Player: nothing else may be asked of the wallet, and Kasor signs nothing.
 */
export async function swapInstructions(
  quote: SwapQuote,
  player: Address,
  post: JupiterPost = jupiterPost,
): Promise<SwapInstructions> {
  const answer = await post(`${JUPITER_SWAP}/swap-instructions`, {
    quoteResponse: quote.raw,
    userPublicKey: player,
    wrapAndUnwrapSol: true,
    dynamicComputeUnitLimit: true,
    prioritizationFeeLamports: {
      priorityLevelWithMaxLamports: { maxLamports: MAX_PRIORITY_LAMPORTS, priorityLevel: "high" },
    },
  });
  const b = answer.body as
    | {
        computeBudgetInstructions?: RawInstruction[];
        setupInstructions?: RawInstruction[];
        swapInstruction?: RawInstruction;
        cleanupInstruction?: RawInstruction | null;
        otherInstructions?: RawInstruction[];
        addressLookupTableAddresses?: string[];
        computeUnitLimit?: number;
      }
    | undefined;
  if (answer.status !== 200 || !b?.swapInstruction || typeof b.computeUnitLimit !== "number")
    throw new SwapRefused(NOT_BUILT);
  const raw = [
    ...(b.setupInstructions ?? []),
    b.swapInstruction,
    ...(b.cleanupInstruction ? [b.cleanupInstruction] : []),
    ...(b.otherInstructions ?? []),
  ].filter((ix) => ix.programId !== COMPUTE_BUDGET);
  if (raw.some((ix) => ix.accounts.some((a) => a.isSigner && a.pubkey !== player)))
    throw new SwapRefused(NOT_BUILT);
  const prices = (b.computeBudgetInstructions ?? []).map(unitPriceOf).filter((p) => p !== undefined);
  return {
    instructions: raw.map(toInstruction),
    computeUnits: b.computeUnitLimit,
    unitPrice: prices[0] ?? 0n,
    tables: (b.addressLookupTableAddresses ?? []).map((t) => address(t)),
  };
}
