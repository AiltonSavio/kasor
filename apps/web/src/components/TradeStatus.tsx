import type { VenueView } from "@/lib/loanModel";
import { SIMULATED_TAG } from "@/lib/simulated";
import type { SimulatedTrade } from "@/lib/trade";
import { tradeStatus } from "@/lib/tradeStatus";

export function TradeStatus({ trade, practice }: { trade: SimulatedTrade; practice: boolean }) {
  return (
    <div className="trade-status-block">
      <p className="receipt-block-head">
        Your trade {practice ? <span className="sim-tag">{SIMULATED_TAG}</span> : "on Phoenix"}
      </p>
      <TradeStatusLine trade={trade} />
    </div>
  );
}

export function TradeStatusLine({ trade }: { trade: SimulatedTrade }) {
  const status = tradeStatus(trade);
  return <p className={`trade-status ${status.state}`}>{status.text}</p>;
}

/** The Venue when it is a perps trade (practice or Phoenix). */
export const tradeVenue = (venue: VenueView) =>
  venue.key === "practice" || venue.key === "phoenix" ? venue : undefined;
