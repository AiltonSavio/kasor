import { approvalLine } from "./approval";
import { sendAndConfirm } from "./chain";
import { describeError } from "./flow";
import {
  getMarket,
  getOrderStatus,
  getPositions,
  type LiveMarket,
  postClaim,
  postExecute,
  postOrder,
} from "./predict/api";
import { type BetFiguresRead, computeFigures } from "./predict/figures";
import type { PredictChoice, PredictOption } from "./predict/markets";
import { buildOrderRequest, type OrderRefusal } from "./predict/order";
import { checkClaimTransaction, checkOrderTransaction, checkRoundTransaction } from "./predict/orderCheck";
import { claimSimulated, placeSimulatedBet, type SimMarket, simulatedState } from "./predict/sim";
import { type BetState, betState, type Position } from "./predict/state";
import { loadBet, type StoredBet, saveBet } from "./predict/store";
import { ROUNDS_ENABLED } from "./predict/switches";
import type { WaitProgress } from "./wait";
import type { AppWallet } from "./wallet/types";

export { loadBet, saveBet };

export type BetPick = {
  choice: PredictChoice;
  option: PredictOption;
  side: "yes" | "no";
  amount: bigint;
  /** The outcome as the Player chose it (a team, "Yes 56,000"), kept with the bet; the market's own title when absent. */
  outcomeLabel?: string;
  /** What the screen showed before approval, when it showed contracts and a fee from the order itself. */
  shown?: { contractsMicro: bigint; feeUsd: bigint | null };
};

/** The order's own figures, put to the Player again when they differ from what was shown. */
export type BetFigures = {
  contractsMicro: bigint | null;
  payoutUsd: bigint | null;
  feeUsd: bigint | null;
  costUsd: bigint | null;
  moved: boolean;
};

/** Whether the build's figures differ from the ones shown: contracts by more than 1%, a fee more than a cent higher, or nothing was shown. */
export function figuresMoved(
  shown: BetPick["shown"],
  built: { contractsMicro: bigint | null; feeUsd: bigint | null },
): boolean {
  if (!shown || shown.feeUsd === null || built.contractsMicro === null || built.feeUsd === null) return true;
  const diff =
    built.contractsMicro > shown.contractsMicro
      ? built.contractsMicro - shown.contractsMicro
      : shown.contractsMicro - built.contractsMicro;
  return diff * 100n > shown.contractsMicro || built.feeUsd > shown.feeUsd + 10_000n;
}
export type BetOutcome = { ok: true; bet: StoredBet } | { ok: false; message: string };

/** The seams the run uses, replaced in tests. */
export type RunDeps = {
  fetch?: typeof fetch;
  send?: (signed: Uint8Array, lastValidBlockHeight?: bigint) => Promise<string>;
  save?: (bet: StoredBet) => void;
  now?: () => bigint;
  getMarket?: (marketId: string) => Promise<LiveMarket>;
  /** The rounds switch, replaced in tests. */
  roundsEnabled?: boolean;
};

const nowSeconds = () => BigInt(Math.floor(Date.now() / 1000));
const toBase64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes));

/** What the Player reads for each refusal, with no vendor or plumbing named. */
const REFUSALS: Record<OrderRefusal["kind"], string> = {
  "below-minimum": "That is below the smallest bet, $5.",
  "not-enough-usdc": "Your wallet does not hold enough USDC for this bet.",
  "market-unavailable": "This market cannot be bought right now. Pick another.",
  "no-liquidity": "Nobody is selling at this price right now. Try again in a moment, or pick another market.",
  "market-closed": "This market has closed.",
  "try-again": "We could not prepare the bet. Try again in a moment.",
  "region-blocked": "Betting is not available where you are.",
  "rate-limited": "Too many requests. Try again in a few seconds.",
  unknown: "We could not place the bet. Try again in a moment.",
};

/**
 * The bet, after the Loan has paid out. On the real route: build the order, check the transaction it returns, ask the wallet, send,
 * remember. In the sandbox (devnet) there is no order to build: the bet is placed at the real market's price now and followed through
 * the same states. A refusal at any step is a sentence for the Player, and nothing is signed after a failed check.
 */
export async function runBet(input: {
  wallet: Pick<AppWallet, "name" | "address" | "signTransaction">;
  card: string;
  /** The Loan that paid for the bet: the bet is remembered under it. */
  loanNumber: bigint;
  pick: BetPick;
  title: string;
  network: "mainnet" | "devnet";
  /** What the Loan paid out; a bet may not be larger. */
  available?: bigint;
  onProgress: (progress: WaitProgress) => void;
  /** Asked with the order's own figures when they moved; false stops before anything is signed. */
  confirm?: (figures: BetFigures) => Promise<boolean>;
  deps?: RunDeps;
}): Promise<BetOutcome> {
  const { wallet, pick, onProgress } = input;
  const deps = input.deps ?? {};
  const save = deps.save ?? saveBet;
  const now = (deps.now ?? nowSeconds)();
  try {
    if (input.available !== undefined && pick.amount > input.available) {
      return { ok: false, message: "That is more than your loan paid out. Choose a smaller bet." };
    }
    if (pick.choice.kind === "round" && !(deps.roundsEnabled ?? ROUNDS_ENABLED)) {
      return { ok: false, message: "This market cannot be bought right now. Pick another." };
    }
    let request: ReturnType<typeof buildOrderRequest>;
    try {
      request = buildOrderRequest({
        owner: wallet.address,
        choice: pick.choice,
        option: pick.option,
        side: pick.side,
        amount: pick.amount,
      });
    } catch {
      return {
        ok: false,
        message: "That bet is outside what this market takes. Change the amount or pick another.",
      };
    }
    if (input.network === "devnet") {
      onProgress({ step: "place", approving: false });
      let live: LiveMarket | undefined;
      try {
        live = await (deps.getMarket ?? ((id: string) => getMarket(id, deps.fetch)))(pick.option.marketId);
      } catch {
        live = undefined;
      }
      const bet = placeSimulatedBet({
        market: {
          marketId: pick.option.marketId,
          closeTime: live?.closeTime ?? pick.option.closeTime,
          yesPriceUsd: live?.yesPriceUsd ?? pick.option.yesPriceUsd,
          noPriceUsd: live?.noPriceUsd ?? pick.option.noPriceUsd,
        },
        side: pick.side,
        amount: pick.amount,
        now,
        instant: pick.choice.fill === "instant",
      });
      const stored: StoredBet = {
        kind: "stand-in",
        card: input.card,
        loanNumber: input.loanNumber,
        owner: wallet.address,
        title: input.title,
        label: pick.outcomeLabel ?? pick.option.label,
        amount: pick.amount,
        bet,
        resolvedAt: null,
        result: null,
      };
      save(stored);
      return { ok: true, bet: stored };
    }

    onProgress({ step: "place", approving: false });
    const built = await postOrder(request, deps.fetch);
    if (!built.ok) return { ok: false, message: REFUSALS[built.refusal.kind] };
    const { placed } = built;
    const shown = { owner: wallet.address, amount: pick.amount };
    const verdict =
      pick.choice.kind === "round"
        ? checkRoundTransaction(placed.transaction, shown)
        : await checkOrderTransaction(placed.transaction, shown, placed);
    if (!verdict.ok) return { ok: false, message: verdict.message };
    const moved = figuresMoved(pick.shown, placed);
    if (moved && input.confirm) {
      const agreed = await input.confirm({
        contractsMicro: placed.contractsMicro,
        payoutUsd: placed.payoutUsd,
        feeUsd: placed.feeUsd,
        costUsd: placed.costUsd,
        moved,
      });
      if (!agreed) {
        return {
          ok: false,
          message: "The bet was not placed. The USDC you borrowed is in your wallet. Try again, or repay it.",
        };
      }
    }
    onProgress({ step: "place", approving: true });
    const signed = await wallet.signTransaction(
      Uint8Array.from(atob(placed.transaction), (c) => c.charCodeAt(0)),
    );
    onProgress({ step: "place", approving: false });
    let signature: string;
    if (placed.execution.context.type === "create_order") {
      signature = await (deps.send ?? ((tx, last) => sendAndConfirm(tx, last)))(
        signed,
        placed.lastValidBlockHeight ?? undefined,
      );
    } else {
      const sent = await postExecute(toBase64(signed), placed.execution.context, deps.fetch);
      if (!sent.ok) return { ok: false, message: REFUSALS.unknown };
      signature = sent.signature;
    }
    const stored: StoredBet = {
      kind: "order",
      card: input.card,
      loanNumber: input.loanNumber,
      owner: wallet.address,
      marketId: pick.option.marketId,
      title: input.title,
      label: pick.outcomeLabel ?? pick.option.label,
      isYes: pick.side === "yes",
      amount: pick.amount,
      closeTime: pick.option.closeTime,
      placedAt: now,
      orderPubkey: placed.orderPubkey,
      positionPubkey: placed.positionPubkey,
      contractsMicro: placed.contractsMicro,
      feeUsd: placed.feeUsd,
      signature,
    };
    save(stored);
    return { ok: true, bet: stored };
  } catch (e) {
    return { ok: false, message: describeError(e) };
  }
}

export type BetRead = {
  state: BetState;
  /** True when the claim button may show: only while the API says the position is claimable. */
  canClaim: boolean;
  /** What the build announced when the bet was placed; the position's own figure is in `state`. */
  announcedContractsMicro: bigint | null;
  /** The numbers under the big figure. */
  figures: BetFiguresRead;
  /** The read failed; `state` is the least that is known, not a guess at the truth. */
  failed?: boolean;
};

const NO_FIGURES: BetFiguresRead = {
  entryPriceUsd: null,
  markPriceUsd: null,
  valueUsd: null,
  pnlUsd: null,
  paysIfRightUsd: null,
};

/** Where a bet stands now, from the real API (order status and position) or, in the sandbox, from the real market's price and result. */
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
      } catch {
        // the result is read again next time
      }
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

/** How long to wait before reading again, or null when nothing more will change. Keyless requests are limited to one every two seconds. */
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

/** The claim, on the same care as the bet: only while the position is claimable, the transaction checked before the wallet is asked. */
export async function runClaim(input: {
  wallet: Pick<AppWallet, "name" | "address" | "signTransaction">;
  stored: StoredBet;
  state: BetState;
  onProgress: (line: string) => void;
  deps?: RunDeps;
}): Promise<{ ok: true } | { ok: false; message: string }> {
  const { wallet, stored, state, onProgress } = input;
  const deps = input.deps ?? {};
  if (state.kind !== "won" || state.claim !== "claim-needed")
    return { ok: false, message: "There is nothing to claim yet." };
  try {
    if (stored.kind === "stand-in") {
      (deps.save ?? saveBet)({ ...stored, bet: claimSimulated(stored.bet, (deps.now ?? nowSeconds)()) });
      return { ok: true };
    }
    if (stored.kind === "failed" || !stored.positionPubkey)
      return { ok: false, message: "We could not find this bet's position. Try again in a moment." };
    onProgress("Getting your winnings ready");
    const built = await postClaim(stored.positionPubkey, wallet.address, deps.fetch);
    if (!built.ok) return { ok: false, message: "We could not prepare the claim. Try again in a moment." };
    const verdict = checkClaimTransaction(built.transaction, wallet.address);
    if (!verdict.ok) return { ok: false, message: verdict.message };
    onProgress(approvalLine(wallet.name, false));
    const signed = await wallet.signTransaction(
      Uint8Array.from(atob(built.transaction), (c) => c.charCodeAt(0)),
    );
    await (deps.send ?? ((tx) => sendAndConfirm(tx)))(signed);
    return { ok: true };
  } catch (e) {
    return { ok: false, message: describeError(e) };
  }
}
