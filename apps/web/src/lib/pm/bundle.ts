import { decodePmMarket, PM_AMM_PROGRAM_ADDRESS, type PmMarket } from "@card-margin/sdk";
import { address } from "@solana/kit";
import type { AttestResult } from "@/server/attestor";
import { definitelyNotLanded, fromBase64, rpc } from "../chain";
import type { PmPick, PmSide } from "./market";

/** What the Attestor is asked to put in the Draw: the whole principal buys `side` of `market` for at least `minOutput`. */
export type SwapAsk = { market: string; side: PmSide; minOutput: string };

type Bought = { placed: true; signature: string } | { placed: false; maybe: boolean };

export type BetDraw =
  /** The Attestor refused, with nothing signed: the Card stays deposited and nothing is owed. */
  | { kind: "refused"; attested: Extract<AttestResult, { ok: false }> }
  /** One approval: the Loan's transaction bought the bet. */
  | { kind: "bundled"; signature: string }
  /** Two approvals: the Loan, then the swap, as before the bundle (`swap` says how the second went). */
  | { kind: "separate"; signature: string; swap: Bought };

/**
 * What is kept about the bet, as the chain may hold it. `pending`: a transaction was signed and may land, under this signature,
 * until its blockhash expires (`via` says whether it carries the swap or only the Draw). `placed`: the bundle confirmed, so its
 * swap is the Loan's. `unplaced`: the plain Draw confirmed and the bet is still to buy. `forget`: the chain refused what was sent.
 */
export type BetTrack =
  | { pending: { signature: string; lastValidBlockHeight: string; via: "bundle" | "borrow" | "swap" } }
  | { placed: string }
  | { unplaced: true }
  | { forget: true };

/** Refusals after which the same bet can still be placed in a second approval: the bundle alone could not be built. */
const BORROW_THEN_BET = new Set(["swap-unavailable", "swap-too-large"]);

/**
 * The Draw for a prediction bet. The Attestor is asked for the Draw with the bet in it; the browser checks that transaction
 * against its own bet before the wallet sees it, and a Draw without the bet is never signed in its place. When the Attestor
 * says the bundle cannot be built, a plain Draw is asked for on purpose and the bet is bought after it, as before. Whatever was
 * signed is tracked as pending before it is sent, so an answer that is lost leaves its signature behind for the Card to look up.
 */
export async function drawWithBet<Signed extends { signature: string }>(
  pick: Pick<PmPick, "market" | "side" | "minimum">,
  deps: {
    ask: (swap?: SwapAsk) => Promise<AttestResult>;
    /** The browser's own check; `bet` names the market table a bundle also looks up. */
    check: (
      transaction: string,
      bet?: { table: string },
    ) => Promise<{ ok: true } | { ok: false; message: string }>;
    /** The wallet's signature: the transaction's own, known before it is sent. */
    sign: (transaction: string) => Promise<Signed>;
    send: (signed: Signed, lastValidBlockHeight: bigint) => Promise<unknown>;
    /** The Loan's transaction confirmed. */
    borrowed: (signature: string) => void;
    track: (state: BetTrack) => void;
    /** The swap in its own approval, after a plain Draw. */
    buy: () => Promise<Bought>;
    /** The wallet is about to be asked for the Loan, with its bet or alone. */
    approving: () => void;
  },
): Promise<BetDraw> {
  const sendTracked = async (attested: Extract<AttestResult, { ok: true }>, via: "bundle" | "borrow") => {
    deps.approving();
    const signed = await deps.sign(attested.transaction);
    const { signature } = signed;
    deps.track({ pending: { signature, lastValidBlockHeight: attested.lastValidBlockHeight, via } });
    try {
      await deps.send(signed, BigInt(attested.lastValidBlockHeight));
    } catch (e) {
      if (definitelyNotLanded(e)) deps.track({ forget: true });
      throw e;
    }
    deps.borrowed(signature);
    return signature;
  };
  const swap = { market: pick.market, side: pick.side, minOutput: String(pick.minimum) };
  const bundle = await deps.ask(swap);
  if (bundle.ok) {
    if (!bundle.swap)
      throw new Error("The loan the server prepared does not place your bet, so it was not signed.");
    const verdict = await deps.check(bundle.transaction, { table: bundle.swap.table });
    if (!verdict.ok) throw new Error(verdict.message);
    const signature = await sendTracked(bundle, "bundle");
    deps.track({ placed: signature });
    return { kind: "bundled", signature };
  }
  if (!BORROW_THEN_BET.has(bundle.reason)) return { kind: "refused", attested: bundle };
  const plain = await deps.ask();
  if (!plain.ok) return { kind: "refused", attested: plain };
  const verdict = await deps.check(plain.transaction, undefined);
  if (!verdict.ok) throw new Error(verdict.message);
  const signature = await sendTracked(plain, "borrow");
  deps.track({ unplaced: true });
  return { kind: "separate", signature, swap: await deps.buy() };
}

/** The market's account as the chain holds it now: the mints, vault and creator a bet on it names never change. */
export async function readPmMarket(market: string): Promise<PmMarket> {
  const at = address(market);
  const { value } = await rpc.getAccountInfo(at, { commitment: "confirmed", encoding: "base64" }).send();
  if (!value || value.owner !== PM_AMM_PROGRAM_ADDRESS)
    throw new Error("The market could not be read. Try again in a moment.");
  return decodePmMarket(at, fromBase64(value.data[0]));
}
