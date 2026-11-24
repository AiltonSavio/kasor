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
