import type { TokenVerdict } from "@/server/tokenVerdicts";
import { NETWORKS } from "./config";

export type PreviewQuote = { spend: string; expected: string; minimum: string };

/** Leave 3% headroom for the price to move, capped at the balance available after fees. */
export function previewAmount(spend: bigint, available: bigint): bigint {
  const buffered = (spend * 103n + 99n) / 100n;
  return buffered < available ? buffered : available;
}

/** A quote needs only the mint and the amount. Jupiter never receives a wallet or a request to build a swap. */
export async function previewQuote(
  token: Pick<TokenVerdict, "mint" | "amount" | "spend">,
  signal: AbortSignal,
  read: typeof fetch = fetch,
): Promise<PreviewQuote> {
  if (!token.spend) throw new Error("This token has no quote.");
  const amount = previewAmount(BigInt(token.spend), BigInt(token.amount)).toString();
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

/** The Custom amount as it is typed: digits and one point, six decimals at most, the whole part grouped by thousands. */
export function typedUsdc(text: string): string {
  const clean = text.replace(/[^\d.]/g, "");
  const dot = clean.indexOf(".");
  const whole = (dot < 0 ? clean : clean.slice(0, dot)).replace(/^0+(?=\d)/, "");
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  if (dot < 0) return grouped;
  return `${grouped || "0"}.${clean
    .slice(dot + 1)
    .replace(/\./g, "")
    .slice(0, 6)}`;
}
