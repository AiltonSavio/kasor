import { decodePmMarket, PM_AMM_PROGRAM_ADDRESS, type PmMarket } from "@kasor/sdk";
import { address } from "@solana/kit";
import type { AttestResult } from "@/server/attestor";
import { definitelyNotLanded, fromBase64, rpc } from "../chain";
import type { PmPick, PmSide } from "./market";

export type SwapAsk = { market: string; side: PmSide; minOutput: string };

export type BetDraw =
  | { kind: "refused"; attested: Extract<AttestResult, { ok: false }> }
  | { kind: "bundled"; signature: string };

export type BetTrack =
  | { pending: { signature: string; lastValidBlockHeight: string } }
  | { placed: string }
  | { forget: true };

export async function drawWithBet<Signed extends { signature: string }>(
  pick: Pick<PmPick, "market" | "side" | "minimum">,
  deps: {
    ask: (swap: SwapAsk) => Promise<AttestResult>;
    check: (transaction: string, table: string) => Promise<{ ok: true } | { ok: false; message: string }>;
    sign: (transaction: string) => Promise<Signed>;
    send: (signed: Signed, lastValidBlockHeight: bigint) => Promise<unknown>;
    borrowed: (signature: string) => void;
    track: (state: BetTrack) => "kept" | "busy" | "unsaved";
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

export async function readPmMarket(market: string): Promise<PmMarket> {
  const at = address(market);
  const { value } = await rpc.getAccountInfo(at, { commitment: "confirmed", encoding: "base64" }).send();
  if (!value || value.owner !== PM_AMM_PROGRAM_ADDRESS)
    throw new Error("The market could not be read. Try again in a moment.");
  return decodePmMarket(at, fromBase64(value.data[0]));
}
