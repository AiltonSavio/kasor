import { type Address, address, getTransactionDecoder } from "@solana/kit";
import { NETWORKS, type Network } from "@/lib/config";
import { parseLookupTable } from "@/lib/lookupTable";
import { SALES_PAUSED } from "@/lib/salePaused";
import { parseSaleQuote, type SaleSwapDeps, SaleSwapUnfit, saleSwapBytes } from "@/lib/saleSwap";
import { quoteBuy, SwapRefused, swapInstructions } from "@/lib/tokenSwap";
import { type SolCheck, SolCheckFailed } from "./issueFunds";
import type { CheckoutSwaps } from "./routes";

type Rpc = <T>(method: string, params: unknown[]) => Promise<T>;

/** What a sale-with-swap is built from on a server: its RPC, Collector Crypt's Quote and Kasor's sale table. */
export type SaleIssueDeps = {
  network: Network;
  sol?: SolCheck;
  rpc: Rpc;
  /** Collector Crypt's answer to `POST /api/buyback` for `seller` selling `card` itself. */
  buybackQuote: (seller: string, card: string) => Promise<{ status: number; body: unknown }>;
  /** Kasor's lookup table of the sale's fixed accounts, where one exists on this network. */
  saleTable?: string;
  now?: () => number;
  /** The swap behind the sale: Jupiter's on mainnet unless a rehearsal names its own. */
  swap?: Pick<SaleSwapDeps, "swapNetwork" | "quoteBuy" | "swapInstructions">;
  build?: typeof saleSwapBytes;
  /** What the buyback's allowance can still pay, in USDC base units; undefined while it cannot be read. */
  saleAllowance?: () => Promise<bigint | undefined>;
  log?: (line: Record<string, unknown>) => void;
};

/**
 * Builds a Card's sale and the swap of what it pays as one transaction (`saleSwapBytes`), and runs it on the chain
 * unsigned before anyone is asked to sign it: one the chain would refuse is answered as not fitting, so the sale falls
 * back to two approvals instead of a failed one.
 */
export function saleIssuer(deps: SaleIssueDeps) {
  const nonCore = new Map<string, number>();
  const { rpc, network } = deps;
  const now = () => Math.floor((deps.now?.() ?? Date.now()) / 1000);
  const log = deps.log ?? ((line) => console.warn(JSON.stringify(line)));
  const chain: SaleSwapDeps = {
    network,
    now,
    saleQuote: async (card, seller) => {
      const answer = await deps.buybackQuote(seller, card);
      const quote = parseSaleQuote(answer.status, answer.body, { network, now: now() });
      // The purchase record has no standard. Use the provider's answer only while its Quote is live.
      if (quote.standard && quote.standard !== "core") {
        const at = now();
        for (const [key, until] of nonCore) if (until <= at) nonCore.delete(key);
        nonCore.set(card, quote.expiresAt);
      }
      return quote;
    },
    swapNetwork: "mainnet",
    quoteBuy: (input) => quoteBuy(input),
    // Jupiter cannot measure the swap alone: its USDC does not exist before the sale in front of it.
    swapInstructions: (quote, player) => swapInstructions(quote, player, undefined, false),
    ...deps.swap,
    tables: async (tables) => {
      if (!tables.length) return {};
      const { value } = await rpc<{ value: ({ data: [string, string] } | null)[] }>("getMultipleAccounts", [
        tables,
        { encoding: "base64", commitment: "confirmed" },
      ]);
      const held: Record<Address, Address[]> = {};
      tables.forEach((table, i) => {
        const account = value[i];
        if (!account) throw new Error(`the sale table ${table} is not on chain`);
        held[table] = parseLookupTable(Uint8Array.from(Buffer.from(account.data[0], "base64")));
      });
      return held;
    },
    saleTable: deps.saleTable ? address(deps.saleTable) : undefined,
    blockhash: async () => {
      const { value } = await rpc<{ value: { blockhash: string; lastValidBlockHeight: number } }>(
        "getLatestBlockhash",
        [{ commitment: "confirmed" }],
      );
      return {
        blockhash: value.blockhash as Awaited<ReturnType<SaleSwapDeps["blockhash"]>>["blockhash"],
        lastValidBlockHeight: BigInt(value.lastValidBlockHeight),
      };
    },
  };
  const issue: NonNullable<CheckoutSwaps["issueSale"]> = async ({ wallet, card, mint }) => {
    // A sale kept in USDC has an exact output and contributes no conversion instructions.
    const usdc: SaleSwapDeps = {
      ...chain,
      swapNetwork: network,
      quoteBuy: async ({ usdc }) => ({
        mode: "ExactIn",
        spendMax: usdc,
        receiveMin: usdc,
        outAmount: usdc,
        impact: 0,
        raw: null,
      }),
      swapInstructions: async () => ({ instructions: [], computeUnits: 0, unitPrice: 0n, tables: [] }),
    };
    const built = await (deps.build ?? saleSwapBytes)(
      { card: address(card), seller: address(wallet), mint },
      mint === NETWORKS[network].usdcMint ? usdc : chain,
    );
    const allowance = await deps.saleAllowance?.();
    if (allowance !== undefined && built.sale > allowance) throw new SwapRefused(SALES_PAUSED);
    const wire = Buffer.from(built.bytes).toString("base64");
    const [fee, run] = await Promise.all([
      rpc<{ value: number | null }>("getFeeForMessage", [
        Buffer.from(getTransactionDecoder().decode(built.bytes).messageBytes).toString("base64"),
        { commitment: "confirmed" },
      ]),
      rpc<{ value: { err: unknown; logs?: string[] | null } }>("simulateTransaction", [
        wire,
        { encoding: "base64", sigVerify: false, commitment: "confirmed" },
      ]),
    ]);
    if (fee.value === null || !Number.isSafeInteger(fee.value) || fee.value < 0)
      throw new Error("Network fee unavailable");
    if (run.value.err) {
      // A fee payer short of SOL can fail simulation before any sale instruction executes.
      if (deps.sol) {
        const inputs = { bytes: built.bytes, fee: fee.value };
        const result = await deps.sol(wallet, inputs.bytes, inputs.fee).catch(() => undefined);
        if (!result) throw new SolCheckFailed(inputs);
        if (result.balance < result.need) throw new SolCheckFailed(inputs, result.need);
      }
      log({
        level: "warn",
        msg: "sale-swap-would-fail",
        card,
        mint,
        error: run.value.err,
        logs: run.value.logs?.slice(-6),
      });
      throw new SaleSwapUnfit("This sale and its swap can't run as one transaction right now.");
    }
    return {
      transaction: built.bytes,
      feeLamports: fee.value,
      validUntil: built.lastValidBlockHeight,
      sale: built.sale,
      outAmount: built.outAmount,
      minOut: built.minOut,
      impact: built.impact,
      quoteExpiresAt: built.quoteExpiresAt,
    };
  };
  return Object.assign(issue, { knownNonCore: (card: string) => (nonCore.get(card) ?? 0) > now() });
}
