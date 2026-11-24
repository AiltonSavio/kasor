import type { Address } from "@solana/kit";
import type { AttestResult } from "@/server/attestor";
import { type CustodyQuote, parseCustodyQuote } from "./cc";
import { fromBase64, sendAndConfirm } from "./chain";
import { CC_API } from "./config";
import { custodyOf } from "./txs";
import type { AppWallet } from "./wallet/types";

/** A Quote that names the Card's Custody as the seller: the offer the Settle will need, and the Draw's price. */
export async function requestCustodyQuote(card: Address): Promise<CustodyQuote> {
  const url = typeof window === "undefined" ? `${CC_API}/api/buyback` : "/api/cc/buyback";
  const res = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      playerAddress: await custodyOf(card),
      nftAddress: card,
      sellerProgram: "card-margin",
    }),
  });
  return parseCustodyQuote(res.status, await res.json().catch(() => ({})));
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
  const signed = await wallet.signTransaction(fromBase64(attested));
  return sendAndConfirm(signed, lastValidBlockHeight);
}

export type PreflightAnswer = { refused: false } | { refused: true; reason: string; message: string };

/**
 * `POST /api/attest/preflight`: would this Player be refused a Draw of this size? Asked before the Deposit, so a refusal the
 * server already knows costs the Player nothing. A courtesy and never a gate: a missing route, a network error, a busy (429, 503)
 * or unreadable answer all read as "not refused", because the real path still refuses on its own. The one "unavailable"
 * answer that is a refusal is `attestor-not-configured`: borrowing is not switched on at all.
 */
export async function askPreflight(
  input: { player: string; principal: bigint; price?: bigint },
  fetchFn: typeof fetch = fetch,
): Promise<PreflightAnswer> {
  try {
    const res = await fetchFn("/api/attest/preflight", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        player: input.player,
        principal: input.principal.toString(),
        ...(input.price !== undefined ? { price: input.price.toString() } : {}),
      }),
    });
    const body = (await res.json()) as { ok?: unknown; kind?: unknown; reason?: unknown; message?: unknown };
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
    return { refused: false };
  } catch {
    return { refused: false };
  }
}
