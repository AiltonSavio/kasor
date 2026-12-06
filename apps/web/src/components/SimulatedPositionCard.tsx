import type { PmSide } from "@/lib/pm/market";
import type { HeldWorldBet } from "@/lib/pm/worldBets";
import { PositionCard } from "./PositionCard";

const micro = (value: bigint) => Number(value);

/** What one share of the side held is worth now: the open market's price, a dollar once won, nothing once lost. */
function worthPerShare(bet: HeldWorldBet, priceNow: number | undefined): number {
  if (bet.winner !== 0) return bet.won ? 1_000_000 : 0;
  return priceNow ?? micro(bet.entry);
}

/** A simulated bet on a World preview market, drawn as its market's card with the chip that marks it. */
export function SimulatedPositionCard({
  bet,
  priceNow,
  lead,
  now = Math.floor(Date.now() / 1000),
}: {
  bet: HeldWorldBet;
  priceNow?: { yes: number; no: number };
  lead?: boolean;
  now?: number;
}) {
  const side: PmSide = bet.side;
  const price = priceNow ? priceNow[side] : undefined;
  const shares = micro(bet.shares);
  return (
    <PositionCard
      market={bet.market}
      title={bet.title}
      side={side}
      read={{
        title: bet.title,
        amount: shares,
        winner: bet.winner,
        end: bet.end,
        worth: Math.round((shares * worthPerShare(bet, price)) / 1_000_000),
      }}
      now={now}
      busy={false}
      canClaim={false}
      lead={lead}
      simulated={{ kind: bet.kind, linked: bet.winner === 0 && bet.end > now }}
    />
  );
}

/** Your bet on one World preview market: its simulated bets, as cards. */
export function SimulatedBets({ bets }: { bets: HeldWorldBet[] }) {
  if (bets.length === 0) return null;
  return (
    <section className="pos-section" aria-labelledby="pos-heading">
      <h2 id="pos-heading" className="predict-heading">
        Your bet
      </h2>
      <ul className="pb-list pos-list">
        {bets.map((b) => (
          <SimulatedPositionCard key={`${b.market}:${b.side}:${b.placedAt}`} bet={b} />
        ))}
      </ul>
    </section>
  );
}
