import { AccountRole, type Address, address, getTransactionDecoder, type Instruction } from "@solana/kit";
import { fromBase64 } from "./chain";
import { NETWORKS, type Network } from "./config";
import { THRESHOLDS } from "./tokenVerdict";

export const JUPITER_SWAP = "https://lite-api.jup.ag/swap/v1";
const USDC = NETWORKS.mainnet.usdcMint;

/** Swaps run on mainnet only: Jupiter has no devnet, so devnet shows the verdicts and marks the swap mainnet only. */
export const swapsOn = (network: Network) => network === "mainnet";

export const SWAP_RULES = {
  slippageBps: 100,
  headroomPct: 3n,
  maxImpact: THRESHOLDS.maxImpact,
  exactInTries: 3,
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
const NO_ROUTE = "No swap route can sell it for USDC right now.";
const BUSY = "The swap service is busy. Try again in a moment.";
/** Jupiter turned the request away (its rate limit, or down): that says nothing about a route. */
const turnedAway = (status: number) => status === 429 || status >= 500;

export async function quoteSwap(
  input: {
    inputMint: string;
    spendable: bigint;
    short: bigint;
    estimate: bigint;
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
    if (
      q.inputMint !== input.inputMint ||
      q.outputMint !== USDC ||
      q.swapMode !== mode ||
      q.slippageBps !== SWAP_RULES.slippageBps ||
      !Array.isArray(q.routePlan) ||
      !q.routePlan.length ||
      ![q.inAmount, q.outAmount, q.otherAmountThreshold].every((units) => /^[1-9]\d*$/.test(units)) ||
      !q.priceImpactPct.trim() ||
      !Number.isFinite(impact) ||
      impact < 0 ||
      (mode === "ExactOut"
        ? q.outAmount !== String(input.short) || BigInt(q.otherAmountThreshold) < BigInt(q.inAmount)
        : BigInt(q.otherAmountThreshold) > BigInt(q.outAmount))
    )
      throw new SwapBusy("Invalid payment quote. Get a fresh quote before approving.");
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
  if (exact.status === 200) {
    if (!isQuote(exact.body)) throw new SwapBusy("Invalid payment quote");
    return accept("ExactOut", exact.body);
  }
  if (turnedAway(exact.status)) throw new SwapBusy(BUSY);
  if (input.estimate <= 0n) throw new SwapRefused(NO_ROUTE);

  let amount = (input.estimate * (100n + SWAP_RULES.headroomPct)) / 100n;
  for (let i = 0; i < SWAP_RULES.exactInTries; i++) {
    if (amount > input.spendable) throw new SwapRefused(NOT_ENOUGH);
    const answer = await ask("ExactIn", amount);
    if (turnedAway(answer.status)) throw new SwapBusy(BUSY);
    if (answer.status !== 200 || !isQuote(answer.body)) throw new SwapRefused(NO_ROUTE);
    const least = BigInt(answer.body.otherAmountThreshold);
    if (least >= input.short) return accept("ExactIn", answer.body);
    amount = (amount * input.short * 1005n) / ((least > 0n ? least : 1n) * 1000n);
  }
  throw new SwapRefused(NO_ROUTE);
}

/** A swap of exactly `usdc` into a token: the sale's USDC into the app's deposit token. */
export async function quoteBuy(
  input: { outputMint: string; usdc: bigint },
  get: JupiterGet = jupiterGet,
): Promise<SwapQuote & { outAmount: bigint }> {
  const answer = await get(
    `${JUPITER_SWAP}/quote?inputMint=${USDC}&outputMint=${input.outputMint}&amount=${input.usdc}` +
      `&swapMode=ExactIn&slippageBps=${SWAP_RULES.slippageBps}`,
  );
  if (turnedAway(answer.status)) throw new SwapBusy(BUSY);
  if (answer.status !== 200) throw new SwapRefused("No swap route can buy it with USDC right now.");
  // A malformed success is retryable. Never cache it as a refusal or build a swap from it.
  const q = answer.body as Record<string, unknown> | null;
  if (
    !isQuote(q) ||
    q.inputMint !== USDC ||
    q.outputMint !== input.outputMint ||
    q.swapMode !== "ExactIn" ||
    q.inAmount !== String(input.usdc) ||
    !Array.isArray(q.routePlan) ||
    !q.routePlan.length ||
    !/^[1-9]\d*$/.test(q.otherAmountThreshold) ||
    !/^[1-9]\d*$/.test(q.outAmount) ||
    !q.priceImpactPct.trim()
  )
    throw new SwapBusy("Invalid sale quote");
  const impact = Number(q.priceImpactPct);
  const spendMax = input.usdc;
  const receiveMin = BigInt(q.otherAmountThreshold);
  const outAmount = BigInt(q.outAmount);
  if (outAmount < receiveMin || !Number.isFinite(impact) || impact < 0)
    throw new SwapBusy("Invalid sale quote");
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
