import { formatShortfall, formatUsdc } from "@/lib/money";
import type { SwapPhase } from "@/lib/tokenPay";
import { SwapRefused, SwapShort } from "@/lib/tokenSwap";
import type { TokenVerdict, VerdictsReport } from "@/server/tokenVerdicts";
import type { Purpose } from "../TokenPaySheet";

export const VERDICT_WORDS: Record<TokenVerdict["verdict"], string> = {
  "can-pay": "Can pay",
  "thin-market": "Thin market",
  "cant-pay": "Can't pay",
};

/** A token whose live quote refused it, whatever the report said of it. */
export const REFUSED_WORDS = "Can't pay now";

export const PHASE_WORDS: Record<Purpose, Record<SwapPhase, string>> = {
  pack: {
    preparing: "Preparing the swap.",
    approving: "Approve the swap in your wallet. The Pack is the second approval.",
    confirming: "Swapping into USDC. The Pack payment comes next.",
  },
  loan: {
    preparing: "Preparing the swap.",
    approving: "Approve in your wallet.",
    confirming: "Swapping and repaying.",
  },
  seat: {
    preparing: "Preparing the swap and the seat.",
    approving: "Approve in your wallet: the swap and the seat go together.",
    confirming: "Swapping and taking your seat.",
  },
  "seat-open": {
    preparing: "Preparing the swap.",
    approving: "Approve the swap in your wallet. The seat is the second approval.",
    confirming: "Swapping into USDC. The seat comes next.",
  },
};

/** A Pack whose swap and payment share one transaction. */
export const SINGLE_WORDS = {
  approvals: "One approval: the swap and the Pack go together. If either fails, neither happens.",
  preparing: "Preparing the swap and the Pack.",
  approving: "Approve in your wallet: the swap and the Pack go together.",
  confirming: "Swapping and paying for the Pack.",
};

const NO_QUOTE = "No swap quote can be read right now. Try again in a moment.";

/** Why a token cannot pay right now, with what the swap needs of it when the wallet holds too little. */
export const refusalOf = (error: unknown) => ({
  words: error instanceof SwapRefused ? error.message : NO_QUOTE,
  needed: error instanceof SwapShort ? error.needed : undefined,
});

export const EXTRA_USDC = "Extra USDC from the swap stays in your wallet.";

const SEAT_WORDS = {
  title: "Pay your seat with a token",
  due: "seat",
  row: "Your seat",
  verb: "take seat",
  afterAdding: "take your seat",
};

export const WORDS: Record<
  Purpose,
  { title: string; due: string; row: string; approvals: string; verb: string; afterAdding: string }
> = {
  pack: {
    title: "Pay with a token you hold",
    due: "pack",
    row: "Pack",
    approvals: "Two approvals: the swap, then the Pack.",
    verb: "rip",
    afterAdding: "press Rip",
  },
  loan: {
    title: "Pay with a token you hold",
    due: "owed",
    row: "You owe",
    approvals: "One approval: the swap and the Repay go together. If either fails, neither happens.",
    verb: "repay",
    afterAdding: "press Repay",
  },
  seat: {
    ...SEAT_WORDS,
    approvals: "One approval: the swap and the seat go together. If either fails, neither happens.",
  },
  "seat-open": {
    ...SEAT_WORDS,
    approvals:
      "Two approvals: first the swap, then the seat. If the seat fails after the swap, the USDC stays in your wallet.",
  },
};

/**
 * What still pays once a token's quote refused it: another token in the list that can pay, else USDC, with what is
 * left to add. A token's page lists its own token alone, so there it is always USDC.
 */
export function whatStillPays(report: VerdictsReport, purpose: Purpose, otherTokenPays: boolean) {
  const due = BigInt(report.due);
  const held = BigInt(report.usdcHeld);
  const afterAdding = WORDS[purpose].afterAdding;
  if (held >= due)
    return `The ${formatUsdc(held)} USDC in this wallet pays for it: close this and pay in USDC.`;
  const add = held === 0n ? `${formatShortfall(due)} USDC` : `${formatShortfall(due - held)} more USDC`;
  if (otherTokenPays) return `Pick another token, or add ${add} and ${afterAdding}.`;
  return held === 0n
    ? `This wallet holds no USDC. Add ${add} to it, then ${afterAdding}.`
    : `Pay in USDC instead: add ${add} to this wallet, then ${afterAdding}.`;
}
