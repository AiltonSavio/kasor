import type { RunDeps } from "../predictRun";
import { getMarket, getOrderStatus, getPositions } from "./api";
import { type BetFiguresRead, computeFigures } from "./figures";
import { type SimMarket, simulatedState } from "./sim";
import { type BetState, betState, type Position } from "./state";
import { type StoredBet, saveBet } from "./store";

const nowSeconds = () => BigInt(Math.floor(Date.now() / 1000));

export type BetRead = {
  state: BetState;
  canClaim: boolean;
  announcedContractsMicro: bigint | null;
  figures: BetFiguresRead;
  failed?: boolean;
};

const NO_FIGURES: BetFiguresRead = {
  entryPriceUsd: null,
  markPriceUsd: null,
  valueUsd: null,
  pnlUsd: null,
  paysIfRightUsd: null,
};

export async function readBetState(
  stored: StoredBet,
  deps: RunDeps & { fetch?: typeof fetch } = {},
): Promise<BetRead> {
  if (stored.kind === "failed")
    return { state: { kind: "failed" }, canClaim: false, announcedContractsMicro: null, figures: NO_FIGURES };
  if (stored.kind === "stand-in") {
    const now = (deps.now ?? nowSeconds)();
    let { resolvedAt, result } = stored;
    let price: { yes: bigint | null; no: bigint | null } | undefined;
    if (result === null) {
      try {
        const live = await (deps.getMarket ?? ((id: string) => getMarket(id, deps.fetch)))(
          stored.bet.marketId,
        );
        price = { yes: live.yesPriceUsd, no: live.noPriceUsd };
        if (live.result !== null) {
          result = live.result;
          resolvedAt = now;
          (deps.save ?? saveBet)({ ...stored, result, resolvedAt });
        }
      } catch {}
    }
    const market: Pick<SimMarket, "result" | "resolvedAt"> = { result, resolvedAt };
    const state = simulatedState(stored.bet, market, now);
    return {
      state,
      canClaim: state.kind === "won" && state.claim === "claim-needed",
      announcedContractsMicro: stored.bet.contractsMicro,
      figures: computeFigures({ stored, state, live: price }),
    };
  }
  try {
    const positions = await getPositions(stored.owner, deps.fetch);
    const position: Position | undefined =
      positions.find((p) => stored.positionPubkey !== null && p.pubkey === stored.positionPubkey) ??
      positions.find((p) => p.marketId === stored.marketId && p.isYes === stored.isYes);
    const needsOrder = !position || position.contractsMicro === 0n || position.openOrders > 0;
    const order =
      stored.orderPubkey && needsOrder ? await getOrderStatus(stored.orderPubkey, deps.fetch) : undefined;
    const state = betState({ order, position });
    return {
      state,
      canClaim: state.kind === "won" && state.claim === "claim-needed",
      announcedContractsMicro: stored.contractsMicro,
      figures: computeFigures({ stored, state, position }),
    };
  } catch {
    return {
      state: { kind: "placing" },
      canClaim: false,
      announcedContractsMicro: stored.contractsMicro,
      figures: NO_FIGURES,
      failed: true,
    };
  }
}

export function nextPollDelayMs(state: BetState): number | null {
  switch (state.kind) {
    case "placing":
      return 3_000;
    case "unfilled":
    case "partly-filled":
      return 4_000;
    case "open":
      return 30_000;
    case "awaiting-result":
      return 60_000;
    case "won":
      return state.claim === "claimed" ? null : state.claim === "waiting" ? 10_000 : 60_000;
    default:
      return null;
  }
}
