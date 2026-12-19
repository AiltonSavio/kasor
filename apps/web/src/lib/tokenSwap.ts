import { AccountRole, type Address, address, getTransactionDecoder, type Instruction } from "@solana/kit";
import { fromBase64 } from "./chain";
import { NETWORKS } from "./config";
import { THRESHOLDS } from "./tokenVerdict";

export const JUPITER_SWAP = "https://lite-api.jup.ag/swap/v1";
const USDC = NETWORKS.mainnet.usdcMint;

export { swapsOn } from "./checkout/swapMode";
export const SWAP_RULES = {
  slippageBps: 100,
  headroomPct: 3n,
  maxImpact: THRESHOLDS.maxImpact,
  exactInTries: 3,
  /**
   * Left out of a payment's route. Measured on mainnet 2026-12-18, every Fartcoin and TWO swap the chain refused
   * (Jupiter's price limit, or out of compute) crossed SOL to USDC in one of its thin pools, which paid 2 to 16% under
   * the quote; every other route stayed within 0.2% over ten seconds. Leaving it out cost Fartcoin 0.003%.
   */
  excludeDexes: "Raydium CLMM",
  /**
   * The most a swap may spend past the estimate made at CoinGecko's price. Jupiter's impact and the slip limit are
   * measured from the pool's price at the quote, so a pool pushed down just before it would pass both.
   */
  maxOverEstimatePct: 10n,
} as const;

export type JupiterGet = (url: string) => Promise<{ status: number; body: unknown }>;

export const jupiterGet: JupiterGet = async (url) => {
  const res = await fetch(url);
  return { status: res.status, body: await res.json().catch(() => ({})) };
};

export class SwapRefused extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SwapRefused";
  }
}

export type SwapQuote = {
  mode: "ExactIn" | "ExactOut";
  spendMax: bigint;
  receiveMin: bigint;
  impact: number;
  raw: unknown;
};

type RawQuote = Record<string, unknown> & {
  inAmount: string;
  outAmount: string;
  otherAmountThreshold: string;
  priceImpactPct: string;
};
const isQuote = (b: unknown): b is RawQuote => {
  const q = b as Partial<RawQuote> | undefined;
  return (
    typeof q?.inAmount === "string" &&
    typeof q.outAmount === "string" &&
    typeof q.otherAmountThreshold === "string" &&
    typeof q.priceImpactPct === "string"
  );
};

/** Jupiter turned the request away: nothing was learned about a route, so try again later. */
export class SwapBusy extends SwapRefused {}

const NOT_ENOUGH = "You don't hold enough of it to cover the gap.";
/** The wallet holds less of the token than the swap spends: `needed`, in the token's smallest unit. */
export class SwapShort extends SwapRefused {
  constructor(readonly needed: bigint) {
    super(NOT_ENOUGH);
  }
}
export const impactWords = (impact: number) =>
  `Selling this much would move its price ${(impact * 100).toFixed(1)}%: too much to pay with.`;
const UNDER_PRICE = `Swaps pay over ${SWAP_RULES.maxOverEstimatePct}% under CoinGecko's price now.`;
export const NO_ROUTE = "No swap route to USDC now.";
const BUSY = "The swap service is busy. Try again in a moment.";
/** Jupiter turned the request away (its rate limit, or down): that says nothing about a route. */
const turnedAway = (status: number) => status === 429 || status >= 500;

/** Check the actual limits as well as the route's declared slippage, allowing whole-unit rounding. */
function checkedQuote(
  body: unknown,
  inputMint: string,
  outputMint: string,
  mode: SwapQuote["mode"],
  amount: bigint,
) {
  const invalid = new SwapBusy(
    inputMint === USDC ? "Invalid sale quote" : "Invalid payment quote. Get a fresh quote before approving.",
  );
  if (
    !isQuote(body) ||
    body.inputMint !== inputMint ||
    body.outputMint !== outputMint ||
    body.swapMode !== mode ||
    (body.slippageBps !== undefined && body.slippageBps !== SWAP_RULES.slippageBps) ||
    !Array.isArray(body.routePlan) ||
    !body.routePlan.length ||
    ![body.inAmount, body.outAmount, body.otherAmountThreshold].every((units) => /^[1-9]\d*$/.test(units)) ||
    !body.priceImpactPct.trim() ||
    !Number.isFinite(Number(body.priceImpactPct)) ||
    Number(body.priceImpactPct) < 0
  )
    throw invalid;
  const exactOut = mode === "ExactOut";
  const fixed = BigInt(exactOut ? body.outAmount : body.inAmount);
  const estimate = BigInt(exactOut ? body.inAmount : body.outAmount);
  const threshold = BigInt(body.otherAmountThreshold);
  const slip = exactOut ? threshold - estimate : estimate - threshold;
  if (fixed !== amount || slip < 0n || slip > (estimate * BigInt(SWAP_RULES.slippageBps) + 9999n) / 10000n)
    throw invalid;
  return body;
}

type SwapInput = {
  inputMint: string;
  spendable: bigint;
  short: bigint;
  estimate: bigint;
  maxAccounts?: number;
};

/**
 * A swap of the token into at least the gap in USDC, on a route without `SWAP_RULES.excludeDexes`. Where that route is
 * missing or refused (a token whose deep pool is there), every route is asked under the same rules; if that is refused
 * too, the first route's reason is the one said.
 */
export async function quoteSwap(input: SwapInput, get: JupiterGet = jupiterGet): Promise<SwapQuote> {
  try {
    return await quoteRoute(input, get, SWAP_RULES.excludeDexes);
  } catch (first) {
    if (!(first instanceof SwapRefused) || first instanceof SwapBusy) throw first;
    try {
      return await quoteRoute(input, get, undefined);
    } catch (error) {
      throw error instanceof SwapRefused ? first : error;
    }
  }
}

async function quoteRoute(
  input: SwapInput,
  get: JupiterGet,
  excludeDexes: string | undefined,
): Promise<SwapQuote> {
  const ask = (mode: SwapQuote["mode"], amount: bigint) =>
    get(
      `${JUPITER_SWAP}/quote?inputMint=${input.inputMint}&outputMint=${USDC}&amount=${amount}` +
        `&swapMode=${mode}&slippageBps=${SWAP_RULES.slippageBps}` +
        (excludeDexes ? `&excludeDexes=${encodeURIComponent(excludeDexes)}` : "") +
        (input.maxAccounts ? `&maxAccounts=${input.maxAccounts}` : ""),
    );
  const accept = (mode: SwapQuote["mode"], q: RawQuote): SwapQuote => {
    const impact = Number(q.priceImpactPct);
    if (impact > SWAP_RULES.maxImpact) throw new SwapRefused(impactWords(impact));
    const quote =
      mode === "ExactOut"
        ? { spendMax: BigInt(q.otherAmountThreshold), receiveMin: BigInt(q.outAmount) }
        : { spendMax: BigInt(q.inAmount), receiveMin: BigInt(q.otherAmountThreshold) };
    if (
      input.estimate > 0n &&
      quote.spendMax * 100n > input.estimate * (100n + SWAP_RULES.maxOverEstimatePct)
    )
      throw new SwapRefused(UNDER_PRICE);
    if (quote.spendMax > input.spendable) throw new SwapShort(quote.spendMax);
    return { mode, ...quote, impact, raw: q };
  };

  const exact = await ask("ExactOut", input.short);
  if (exact.status === 200) {
    return accept("ExactOut", checkedQuote(exact.body, input.inputMint, USDC, "ExactOut", input.short));
  }
  if (turnedAway(exact.status)) throw new SwapBusy(BUSY);
  if (input.estimate <= 0n) throw new SwapRefused(NO_ROUTE);

  let amount = (input.estimate * (100n + SWAP_RULES.headroomPct)) / 100n;
  for (let i = 0; i < SWAP_RULES.exactInTries; i++) {
    if (amount > input.spendable) throw new SwapShort(amount);
    const answer = await ask("ExactIn", amount);
    if (turnedAway(answer.status)) throw new SwapBusy(BUSY);
    if (answer.status !== 200) throw new SwapRefused(NO_ROUTE);
    const q = checkedQuote(answer.body, input.inputMint, USDC, "ExactIn", amount);
    const least = BigInt(q.otherAmountThreshold);
    if (least >= input.short) return accept("ExactIn", q);
    amount = (amount * input.short * 1005n) / (least * 1000n);
  }
  throw new SwapRefused(NO_ROUTE);
}

/** A swap of exactly `usdc` into a token: the sale's USDC into the app's deposit token. */
export async function quoteBuy(
  input: { outputMint: string; usdc: bigint; maxAccounts?: number },
  get: JupiterGet = jupiterGet,
): Promise<SwapQuote & { outAmount: bigint }> {
  const answer = await get(
    `${JUPITER_SWAP}/quote?inputMint=${USDC}&outputMint=${input.outputMint}&amount=${input.usdc}` +
      `&swapMode=ExactIn&slippageBps=${SWAP_RULES.slippageBps}` +
      (input.maxAccounts ? `&maxAccounts=${input.maxAccounts}` : ""),
  );
  if (turnedAway(answer.status)) throw new SwapBusy(BUSY);
  if (answer.status !== 200) throw new SwapRefused("No swap route can buy it with USDC right now.");
  // A malformed success is retryable. Never cache it as a refusal or build a swap from it.
  const q = checkedQuote(answer.body, USDC, input.outputMint, "ExactIn", input.usdc);
  const impact = Number(q.priceImpactPct);
  const spendMax = input.usdc;
  const receiveMin = BigInt(q.otherAmountThreshold);
  const outAmount = BigInt(q.outAmount);
  if (impact > SWAP_RULES.maxImpact)
    throw new SwapRefused(
      `Buying this much would move its price ${(impact * 100).toFixed(1)}%: too much to swap into.`,
    );
  return {
    mode: "ExactIn",
    spendMax,
    receiveMin,
    outAmount,
    impact,
    raw: answer.body,
  };
}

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

export const MAX_PRIORITY_LAMPORTS = 1_000_000;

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

export const COMPUTE_BUDGET = "ComputeBudget111111111111111111111111111111";

/** A compute budget instruction: tag 2 sets the unit limit, tag 3 the price of a unit in micro-lamports. */
export function computeBudgetInstruction(tag: 2 | 3, value: bigint): Instruction {
  const data = new Uint8Array(tag === 2 ? 5 : 9);
  const view = new DataView(data.buffer);
  data[0] = tag;
  if (tag === 2) view.setUint32(1, Number(value), true);
  else view.setBigUint64(1, value, true);
  return { programAddress: address(COMPUTE_BUDGET), data };
}

export type SwapInstructions = {
  instructions: Instruction[];
  /** The compute units Jupiter measured the swap at. */
  computeUnits: number;
  unitPrice: bigint;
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

export async function swapInstructions(
  quote: SwapQuote,
  player: Address,
  post: JupiterPost = jupiterPost,
  /** False where the swap spends what an earlier instruction pays in: Jupiter cannot simulate it alone. */
  measured = true,
): Promise<SwapInstructions> {
  const answer = await post(`${JUPITER_SWAP}/swap-instructions`, {
    quoteResponse: quote.raw,
    userPublicKey: player,
    wrapAndUnwrapSol: true,
    dynamicComputeUnitLimit: measured,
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
