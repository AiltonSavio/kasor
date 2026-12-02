import type { TokenVerdict } from "@/server/tokenVerdicts";
import { NETWORKS } from "./config";

export type PreviewQuote = { spend: string; expected: string; minimum: string };

/** A quote needs only the mint and the amount. Jupiter never receives a wallet or a request to build a swap. */
export async function previewQuote(
  token: Pick<TokenVerdict, "mint" | "amount" | "spend">,
  signal: AbortSignal,
  read: typeof fetch = fetch,
): Promise<PreviewQuote> {
  if (!token.spend) throw new Error("This token has no quote.");
  // Leave room for the price to move, up to the spendable balance (already net of SOL kept for fees).
  const buffered = (BigInt(token.spend) * 103n + 99n) / 100n;
  const amount = buffered < BigInt(token.amount) ? buffered.toString() : token.amount;
  const url = new URL("https://lite-api.jup.ag/swap/v1/quote");
  url.search = new URLSearchParams({
    inputMint: token.mint,
    outputMint: NETWORKS.mainnet.usdcMint,
    amount,
    swapMode: "ExactIn",
    slippageBps: "100",
  }).toString();
  const response = await read(url, { method: "GET", signal, cache: "no-store" });
  if (!response.ok) throw new Error("Jupiter has no quote right now. Try again.");
  const q = await response.json();
  if (
    q.inputMint !== token.mint ||
    q.outputMint !== NETWORKS.mainnet.usdcMint ||
    q.inAmount !== amount ||
    q.swapMode !== "ExactIn" ||
    q.slippageBps !== 100 ||
    typeof q.outAmount !== "string" ||
    !/^[1-9]\d*$/.test(q.outAmount) ||
    typeof q.otherAmountThreshold !== "string" ||
    !/^[1-9]\d*$/.test(q.otherAmountThreshold) ||
    BigInt(q.otherAmountThreshold) > BigInt(q.outAmount)
  )
    throw new Error("Jupiter could not confirm this quote. Try again.");
  return { spend: amount, expected: q.outAmount, minimum: q.otherAmountThreshold };
}
