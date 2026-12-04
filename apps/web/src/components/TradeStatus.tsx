import type { VenueView } from "@/lib/loanModel";
import { SIMULATED_TAG } from "@/lib/simulated";
import type { SimulatedTrade } from "@/lib/trade";
import { tradeStatus } from "@/lib/tradeStatus";

export function TradeStatus({ trade, practice }: { trade: SimulatedTrade; practice: boolean }) {
  const status = tradeStatus(trade);
  return (
    <div className="trade-status-block">
      <p className="receipt-block-head">
        Your trade {practice ? <span className="sim-tag">{SIMULATED_TAG}</span> : "on Phoenix"}
      </p>
      <p className={`trade-status ${status.state}`}>{status.text}</p>
    </div>
  );
}

/** The Venue when it is a perps trade (practice or Phoenix). */
export const tradeVenue = (venue: VenueView) =>
  venue.key === "practice" || venue.key === "phoenix" ? venue : undefined;
