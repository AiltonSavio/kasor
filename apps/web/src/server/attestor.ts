// The one place the web app meets the Attestor: the service package's `attestDraw`, run in the route handler on the
// server. The Attestor's key file is read here and nowhere else; it is never sent to the browser or logged. If its
// path is not configured, no Draw is started and the answer says so plainly.
import { loadSigner, attestDraw as serviceAttestDraw } from "@card-margin/service";
import type { CustodyQuote } from "@/lib/cc";
import { createAttestorDeps } from "./attestor-deps";

export type AttestInput = {
  /** The Card's address; the Attestor reads its `buybackExpiresAt` itself. */
  card: string;
  player: string;
  /** Principal in USDC base units, as a decimal string. */
  principal: string;
  /** The `quote` Collector Crypt signed for the Card's Custody. */
  quote: CustodyQuote;
  /** The terms version the Player was shown; the Draw is signed under it and no other. */
  termsVersion: number;
  /** The largest fee the Player was shown, in USDC base units, as a decimal string. */
  maxFee: string;
  /** The earliest Deadline the Player was shown, in unix seconds, as a decimal string. */
  minDeadline: string;
  /** Optional: used once, for a message if the automatic sale fails, and deleted when the Loan closes. */
  email?: string;
};

/** Lower-case kebab reasons the service returns, plus the one this module adds when it is not configured. */
export type AttestReason =
  | "attestor-not-configured"
  | "invalid-request"
  | "loan-not-found"
  | "loan-already-drawn"
  | "not-the-loans-player"
  | "paused"
  | "not-the-configured-attestor"
  | "card-not-in-custody"
  | "player-usdc-account-missing"
  | "no-buyback"
  | "quote-expired"
  | "quote-does-not-match"
  | "window-ended"
  | "window-too-far"
  | "too-little-time-left"
  | "below-smallest-draw"
  | "above-share-limit"
  | "above-loan-cap"
  | "above-total-cap"
  | "collector-crypt-unreachable"
  | "chain-unreachable"
  | (string & {});

export type AttestResult =
  | {
      ok: true;
      /** A base64 Draw transaction already signed by the Attestor, waiting for the Player's signature. */
      transaction: string;
      blockhash: string;
      lastValidBlockHeight: string;
      /** What the Draw will set on the Loan: addresses, and USDC base units / unix seconds as decimal strings. */
      draw: {
        card: string;
        custody: string;
        loan: string;
        player: string;
        attestor: string;
        principal: string;
        fee: string;
        floor: string;
        windowEnd: string;
        deadline: string;
      };
    }
  | {
      ok: false;
      /** "refused": the request cannot succeed as asked. "unavailable": try again later. */
      kind: "refused" | "unavailable";
      reason: AttestReason;
      message: string;
    };

type Deps = Parameters<typeof serviceAttestDraw>[1];

let deps: Promise<Deps> | undefined;

/** Built once from this server's own environment; the key file is read here. */
function getDeps(keyFile: string): Promise<Deps> {
  deps ??= (async () => {
    const { signer } = await loadSigner(keyFile);
    return createAttestorDeps({
      signer,
      rpcUrl: process.env.ATTESTOR_RPC_URL ?? "https://api.devnet.solana.com",
      ccApiBase: process.env.ATTESTOR_CC_API_BASE ?? "https://dev-gacha.collectorcrypt.com",
    });
  })();
  deps.catch(() => {
    deps = undefined;
  });
  return deps;
}

export async function attestDraw(input: AttestInput): Promise<AttestResult> {
  const keyFile = process.env.ATTESTOR_KEY_FILE;
  if (!keyFile) {
    return {
      ok: false,
      kind: "unavailable",
      reason: "attestor-not-configured",
      message: "ATTESTOR_KEY_FILE is not set on this server, so no loan can be started.",
    };
  }
  let resolved: Deps;
  try {
    resolved = await getDeps(keyFile);
  } catch {
    return {
      ok: false,
      kind: "unavailable",
      reason: "attestor-not-configured",
      message: "The Attestor's key file could not be read, so no loan can be started.",
    };
  }
  const outcome = await serviceAttestDraw(input, resolved);
  if (!outcome.ok) {
    return { ok: false, kind: outcome.kind, reason: outcome.reason, message: outcome.message };
  }
  const d = outcome.draw;
  return {
    ok: true,
    transaction: outcome.transaction,
    blockhash: outcome.blockhash,
    lastValidBlockHeight: outcome.lastValidBlockHeight.toString(),
    draw: {
      card: d.card,
      custody: d.custody,
      loan: d.loan,
      player: d.player,
      attestor: d.attestor,
      principal: d.principal.toString(),
      fee: d.fee.toString(),
      floor: d.floor.toString(),
      windowEnd: d.windowEnd.toString(),
      deadline: d.deadline.toString(),
    },
  };
}
