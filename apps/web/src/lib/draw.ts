import type { Address } from "@solana/kit";
import type { AttestResult } from "@/server/attestor";
import { type CustodyQuote, parseCustodyQuote } from "./cc";
import { fromBase64, sendAndConfirm } from "./chain";
import { CC_API } from "./config";
import type { SwapAsk } from "./pm/bundle";
import { keepCustodyQuote, noteServerClock } from "./quoteWait";
import { currentReferral } from "./referral";
import { custodyOf } from "./txs";
import type { AppWallet } from "./wallet/types";

export async function requestCustodyQuote(card: Address): Promise<CustodyQuote> {
  const url = typeof window === "undefined" ? `${CC_API}/api/buyback` : "/api/cc/buyback";
  const sent = Date.now();
  const res = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      playerAddress: await custodyOf(card),
      nftAddress: card,
      sellerProgram: "kasor",
    }),
  });
  if (typeof window !== "undefined") noteServerClock(res.headers.get("date"), sent, Date.now());
  const quote = parseCustodyQuote(res.status, await res.json().catch(() => ({})));
  // Collector Crypt hands this same Quote back for 10 minutes: the next borrow of this Card goes by when it runs out.
  keepCustodyQuote(card, quote.expiresAt);
  return quote;
}

export async function requestAttestedDraw(input: {
  card: Address;
  player: Address;
  principal: bigint;
  quote: CustodyQuote;
  shown: { termsVersion: number; maxFee: bigint; minDeadline: bigint };
  email?: string;
  swap?: SwapAsk;
  split?: { split: string; answer: number };
}): Promise<AttestResult> {
  const { shown, email, ...rest } = input;
  const res = await fetch("/api/attest", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      ...rest,
      principal: input.principal.toString(),
      termsVersion: shown.termsVersion,
      maxFee: shown.maxFee.toString(),
      minDeadline: shown.minDeadline.toString(),
      ...(email ? { email } : {}),
      ref: currentReferral(),
    }),
  });
  const answer = (await res.json().catch(() => undefined)) as Partial<AttestResult> | undefined;
  if (typeof answer?.ok === "boolean") return answer as AttestResult;
  // A page from in front of the Attestor (the host's own error), not the Attestor's answer.
  return {
    ok: false,
    kind: "unavailable",
    reason: "attestor-unreachable",
    message: `The Attestor answered ${res.status} with no answer of its own.`,
  };
}

export async function signAndSendDraw(
  wallet: AppWallet,
  attested: string,
  lastValidBlockHeight: bigint,
): Promise<string> {
  return sendDraw(await signDraw(wallet, attested), lastValidBlockHeight);
}

export const signDraw = (wallet: AppWallet, attested: string) => wallet.signTransaction(fromBase64(attested));

export const sendDraw = (signed: Uint8Array, lastValidBlockHeight: bigint) =>
  sendAndConfirm(signed, lastValidBlockHeight);

/** Why the check gave no clear answer: the server's limit, its outage, or no answer in time. */
type NotClear =
  | { reason: "rate-limited"; retryAfterSecs?: number }
  | { reason: "preflight-unavailable"; cause?: string }
  | { reason: "preflight-timeout" };

export type PreflightAnswer =
  | { refused: false }
  | { refused: true; reason: string; message: string }
  | ({ refused: true; unavailable: true; message: string } & NotClear);

const notClear = (why: NotClear): PreflightAnswer => ({
  refused: true,
  unavailable: true,
  message: "",
  ...why,
});

const PREFLIGHT_TIMEOUT_MS = 8_000;

export async function askPreflight(
  input: { player: string; principal: bigint; price?: bigint; card?: string },
  fetchFn: typeof fetch = fetch,
): Promise<PreflightAnswer> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), PREFLIGHT_TIMEOUT_MS);
  try {
    const sent = Date.now();
    const res = await fetchFn("/api/attest/preflight", {
      method: "POST",
      headers: { "content-type": "application/json" },
      signal: controller.signal,
      body: JSON.stringify({
        player: input.player,
        principal: input.principal.toString(),
        ...(input.price !== undefined ? { price: input.price.toString() } : {}),
        ...(input.card !== undefined ? { card: input.card } : {}),
      }),
    });
    noteServerClock(res.headers.get("date"), sent, Date.now());
    if (res.status === 404) return { refused: false };
    if (res.status === 429) {
      const secs = Number(res.headers.get("retry-after"));
      return notClear({
        reason: "rate-limited",
        ...(Number.isFinite(secs) && secs > 0 ? { retryAfterSecs: secs } : {}),
      });
    }
    const body = (await res.json()) as { ok?: unknown; kind?: unknown; reason?: unknown; message?: unknown };
    if (res.ok && body.ok === true) return { refused: false };
    if (
      body.ok === false &&
      typeof body.reason === "string" &&
      (body.kind === "refused" || body.reason === "attestor-not-configured")
    ) {
      return {
        refused: true,
        reason: body.reason,
        message: typeof body.message === "string" ? body.message : "",
      };
    }
    return notClear({
      reason: "preflight-unavailable",
      ...(typeof body.reason === "string" ? { cause: body.reason } : {}),
    });
  } catch {
    return notClear({ reason: controller.signal.aborted ? "preflight-timeout" : "preflight-unavailable" });
  } finally {
    clearTimeout(timer);
  }
}
