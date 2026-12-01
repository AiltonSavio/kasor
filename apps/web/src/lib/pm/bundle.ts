import { decodePmMarket, PM_AMM_PROGRAM_ADDRESS, type PmMarket } from "@card-margin/sdk";
import { address } from "@solana/kit";
import type { AttestResult } from "@/server/attestor";
import { definitelyNotLanded, fromBase64, rpc } from "../chain";
import type { PmPick, PmSide } from "./market";

/** What the Attestor is asked to put in the Draw: the whole principal buys `side` of `market` for at least `minOutput`. */
export type SwapAsk = { market: string; side: PmSide; minOutput: string };

export type BetDraw =
  /** The Attestor refused, with nothing signed: the Card stays deposited and nothing is owed. */
  | { kind: "refused"; attested: Extract<AttestResult, { ok: false }> }
  /** One approval: the Loan's transaction bought the bet. */
  | { kind: "bundled"; signature: string };

/**
 * What is kept about the bet, as the chain may hold it. `pending`: the bundle was signed and may land, under this signature, until
 * its blockhash expires. `placed`: it confirmed, so its swap is the Loan's. `forget`: the chain refused it.
 */
export type BetTrack =
  | { pending: { signature: string; lastValidBlockHeight: string } }
  | { placed: string }
  | { forget: true };

/**
 * The Draw for a prediction bet, one approval or nothing (Ailton, 2026-12-01: bundle only). The Attestor is asked for the Draw
 * with the bet in it, and any refusal, including a bet that cannot ride with the Draw, borrows nothing: a Loan never exists without
 * its bet, because nothing on chain could tie a later swap to it. The browser checks the bundle against its own bet before the
 * wallet sees it, and a Draw without the bet is never signed. The signed bundle is kept pending before it is sent (and is not sent
 * when that cannot be saved), so a lost answer leaves its signature for the Card to look up.
 */
export async function drawWithBet<Signed extends { signature: string }>(
  pick: Pick<PmPick, "market" | "side" | "minimum">,
  deps: {
    ask: (swap: SwapAsk) => Promise<AttestResult>;
    /** The browser's own check, with the market table the bundle also looks addresses up in. */
    check: (transaction: string, table: string) => Promise<{ ok: true } | { ok: false; message: string }>;
    /** The wallet's signature: the transaction's own, known before it is sent. */
    sign: (transaction: string) => Promise<Signed>;
    send: (signed: Signed, lastValidBlockHeight: bigint) => Promise<unknown>;
    /** The Loan's transaction confirmed. */
    borrowed: (signature: string) => void;
    /**
     * Keeps the bet's state. For `pending`: `busy` when another attempt for this Loan is unresolved, `unsaved` when this
     * browser could not save it; nothing is sent then.
     */
    track: (state: BetTrack) => "kept" | "busy" | "unsaved";
    /** The wallet is about to be asked for the Loan with its bet. */
    approving: () => void;
  },
): Promise<BetDraw> {
  const bundle = await deps.ask({ market: pick.market, side: pick.side, minOutput: String(pick.minimum) });
  if (!bundle.ok) return { kind: "refused", attested: bundle };
  if (!bundle.swap)
    throw new Error("The loan the server prepared does not place your bet, so it was not signed.");
  const verdict = await deps.check(bundle.transaction, bundle.swap.table);
  if (!verdict.ok) throw new Error(verdict.message);
  deps.approving();
  const signed = await deps.sign(bundle.transaction);
  const { signature } = signed;
  const kept = deps.track({ pending: { signature, lastValidBlockHeight: bundle.lastValidBlockHeight } });
  if (kept === "busy") {
    throw new Error(
      "Another borrow and bet for this Card is being confirmed, perhaps in another tab, so nothing was sent. Open the Card to see it.",
    );
  }
  if (kept === "unsaved") {
    throw new Error(
      "This browser could not save your bet, so nothing was sent. Free some space in it and try again.",
    );
  }
  try {
    await deps.send(signed, BigInt(bundle.lastValidBlockHeight));
  } catch (e) {
    if (definitelyNotLanded(e)) deps.track({ forget: true });
    throw e;
  }
  deps.borrowed(signature);
  deps.track({ placed: signature });
  return { kind: "bundled", signature };
}

/** The market's account as the chain holds it now: the mints, vault and creator a bet on it names never change. */
export async function readPmMarket(market: string): Promise<PmMarket> {
  const at = address(market);
  const { value } = await rpc.getAccountInfo(at, { commitment: "confirmed", encoding: "base64" }).send();
  if (!value || value.owner !== PM_AMM_PROGRAM_ADDRESS)
    throw new Error("The market could not be read. Try again in a moment.");
  return decodePmMarket(at, fromBase64(value.data[0]));
}
