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

/** A Quote that names the Card's Custody as the seller: the offer the Settle will need, and the Draw's price. */
export async function requestCustodyQuote(card: Address): Promise<CustodyQuote> {
  const url = typeof window === "undefined" ? `${CC_API}/api/buyback` : "/api/cc/buyback";
  const sent = Date.now();
  const res = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      playerAddress: await custodyOf(card),
      nftAddress: card,
      sellerProgram: "card-margin",
    }),
  });
  // our own route answers in the browser: its clock is the Attestor's, which counts the Quote's floor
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
  /** The terms version, the largest fee and the earliest Deadline the ticket showed. */
  shown: { termsVersion: number; maxFee: bigint; minDeadline: bigint };
  /** Optional, sent only with this request and never kept in the browser. */
  email?: string;
  /** Optional: the bet to put in the same transaction (ticket 46). */
  swap?: SwapAsk;
  /** Optional: the Pack Split seat to take in the same transaction (ticket 77). */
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
      // a referral code this browser keeps: the server binds it to this exact Draw
      ref: currentReferral(),
    }),
  });
  return (await res.json()) as AttestResult;
}

/** Second approval: the Player signs the Attestor-signed Draw and it is sent. */
export async function signAndSendDraw(
  wallet: AppWallet,
  attested: string,
  lastValidBlockHeight: bigint,
): Promise<string> {
  return sendDraw(await signDraw(wallet, attested), lastValidBlockHeight);
}

/** The Player's signature on the Attestor-signed Draw: nothing is sent yet, so a refusal here sent nothing. */
export const signDraw = (wallet: AppWallet, attested: string) => wallet.signTransaction(fromBase64(attested));

/** Sends the signed Draw and waits for its confirmation. */
export const sendDraw = (signed: Uint8Array, lastValidBlockHeight: bigint) =>
  sendAndConfirm(signed, lastValidBlockHeight);

export type PreflightAnswer =
  | { refused: false }
  | { refused: true; reason: string; message: string }
  /** The server did not clearly say the borrow can go ahead, so the Deposit must not be signed. */
  | { refused: true; unavailable: true; reason: "preflight-unavailable"; message: string };

const NOT_CLEAR: PreflightAnswer = {
  refused: true,
  unavailable: true,
  reason: "preflight-unavailable",
  message: "",
};

/** How long the server has to answer before the Player is told to try again. */
const PREFLIGHT_TIMEOUT_MS = 8_000;

/**
 * `POST /api/attest/preflight`: would this Player be refused a Draw of this size? Asked before the Deposit, because after
 * it the Card is in its Custody and the Player has paid. The rule: the Deposit is signed only when the server has just said
 * the borrow can go ahead. `{ ok: true }` goes on, and so does a 404 for the route itself (an older server that has no
 * preflight). Everything else stops: a refusal, any other status, a network error, a timeout, a 429, a 500, a 503 or a body
 * that cannot be read.
 */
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
    return NOT_CLEAR;
  } catch {
    return NOT_CLEAR;
  } finally {
    clearTimeout(timer);
  }
}
