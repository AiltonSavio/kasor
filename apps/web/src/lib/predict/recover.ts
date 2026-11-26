import type { Position } from "./state";
import type { StoredBet } from "./store";

/** A position counts as this Loan's bet only if it opened no earlier than this long before the Loan paid out (clock drift) ... */
const BEFORE_SECONDS = 120n;
/** ... and no later than this long after it: the bet follows the Loan within a minute or two. */
const AFTER_SECONDS = 1_800n;

/**
 * The bet of a Loan whose browser has forgotten it (storage cleared, another device, a crash between the Loan and the bet being
 * remembered), found among the Player's positions at Jupiter. A position is this Loan's when it opened just after the Loan paid out,
 * cost no more than the Loan paid out, and is not already the bet of another Card in this browser. Several fit: the one opened closest
 * after the Loan. None fits: undefined, and the Card shows the Loan alone.
 */
export function recoverBet(input: {
  card: string;
  loanNumber: bigint;
  owner: string;
  /** When the Loan paid out, Unix seconds, and the principal it paid out. */
  drawnAt: bigint;
  principal: bigint;
  positions: Position[];
  /** Position accounts that other Cards already remember. */
  taken: ReadonlySet<string>;
}): Extract<StoredBet, { kind: "order" }> | undefined {
  let best: { position: Position; openedAt: bigint } | undefined;
  for (const position of input.positions) {
    const { openedAt, pubkey, marketId, closeTime, costUsd } = position;
    if (openedAt === null || pubkey === null || marketId === null || closeTime === null) continue;
    if (input.taken.has(pubkey)) continue;
    if (openedAt + BEFORE_SECONDS < input.drawnAt || openedAt > input.drawnAt + AFTER_SECONDS) continue;
    if (costUsd !== null && costUsd > input.principal) continue;
    if (!best || openedAt < best.openedAt) best = { position, openedAt };
  }
  if (!best) return undefined;
  const p = best.position;
  return {
    kind: "order",
    card: input.card,
    loanNumber: input.loanNumber,
    owner: input.owner,
    marketId: p.marketId as string,
    title: p.eventTitle ?? p.outcomeTitle ?? (p.marketId as string),
    label: p.outcomeTitle ?? (p.isYes ? "Yes" : "No"),
    isYes: p.isYes,
    amount: p.costUsd ?? input.principal,
    closeTime: p.closeTime as bigint,
    placedAt: best.openedAt,
    orderPubkey: null,
    positionPubkey: p.pubkey,
    contractsMicro: p.contractsMicro > 0n ? p.contractsMicro : null,
    feeUsd: null,
    signature: "",
  };
}
