import type { LoanRef } from "../loanRef";
import { OVER_BET_SHOWN_SECONDS } from "../looseBets";
import { showsNeverShown } from "../playerWords";
import { type PmSide, sideWon } from "./market";

export type Holding = { market: string; title: string; side: PmSide };
export type ClosedSides = Record<string, "Lost" | "No winning tokens left">;
export function closedPositionSides(
  markets: { market: string; winner: number; yes: string; no: string }[],
  owned: Set<string>,
): ClosedSides {
  const closed: ClosedSides = {};
  for (const m of markets) {
    if (m.winner !== 1 && m.winner !== 2) continue;
    const won = m.winner === 1 ? "yes" : "no";
    closed[`${m.market}:${won === "yes" ? "no" : "yes"}`] = "Lost";
    if (!owned.has(m[won])) closed[`${m.market}:${won}`] = "No winning tokens left";
  }
  return closed;
}

/** A side the wallet holds, its market's result (0 while open, 1 Yes, 2 No), and the Loan that bought it if one did. */
export type HeldPosition = Holding & { winner: number; loan?: LoanRef };

/** The positions page's groups: winnings to claim first, then open markets, then sides that lost. A simulated bet is paid when it wins, so it has nothing to claim. */
export function groupPositions<P extends Pick<HeldPosition, "side" | "winner"> & { outside?: boolean }>(
  held: readonly P[],
) {
  const won = (p: P) => !p.outside && sideWon(p.side, p.winner);
  return {
    toClaim: held.filter(won),
    open: held.filter((p) => p.winner === 0),
    ended: held.filter((p) => p.winner !== 0 && !won(p)),
  };
}

/**
 * Every side the wallet holds, whatever paid for it; a confirmed Loan bet on that side names its Loan. A losing side's
 * shares stay in the wallet for good, so it is shown for as long as a closed Loan's bet is, then left out.
 */
export function heldPositions(
  markets: { market: string; title: string; yes: string; no: string; winner: number; end: number }[],
  ownedMints: Set<string>,
  linked: { ref: LoanRef; position: Pick<Holding, "market" | "side"> & { signature?: string } }[],
  now: number,
): HeldPosition[] {
  const held: HeldPosition[] = [];
  for (const market of markets) {
    if (showsNeverShown(market.title)) continue;
    const lostGone = now >= market.end + Number(OVER_BET_SHOWN_SECONDS);
    for (const side of ["yes", "no"] as const) {
      if (!ownedMints.has(market[side])) continue;
      if (market.winner !== 0 && !sideWon(side, market.winner) && lostGone) continue;
      const loan = linked.find(
        (l) => l.position.signature && l.position.market === market.market && l.position.side === side,
      )?.ref;
      held.push({
        market: market.market,
        title: market.title,
        side,
        winner: market.winner,
        ...(loan ? { loan } : {}),
      });
    }
  }
  return held;
}
