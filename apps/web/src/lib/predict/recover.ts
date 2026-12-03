import type { Position } from "./state";
import type { StoredBet } from "./store";

const BEFORE_SECONDS = 120n;
const AFTER_SECONDS = 1_800n;

export function recoverBet(input: {
  card: string;
  loanNumber: bigint;
  owner: string;
  drawnAt: bigint;
  principal: bigint;
  positions: Position[];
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
