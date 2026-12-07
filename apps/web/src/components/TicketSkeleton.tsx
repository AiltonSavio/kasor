import type { Reveal } from "@/lib/flow";
import type { TicketSelection } from "@/lib/ticketAddress";
import { GlowSlab } from "./GlowSlab";
import { TicketMarketList } from "./MarketListSkeleton";
import { Skeleton, SkLine } from "./Skeletons";

/**
 * The trade ticket's shape while its limits load: the Card stays where the ticket will hold it, and the controls are
 * drawn as placeholders, so the hand-off from "Borrow and trade" is the ticket arriving, not a line of text.
 */
export function TicketSkeleton({ reveal, selection }: { reveal: Reveal; selection?: TicketSelection }) {
  const { address, imageUrl, name } = reveal.card;
  return (
    <div className="ticket" aria-busy="true">
      <p className="visually-hidden" role="status">
        Opening the Borrow ticket
      </p>
      <div className="ticket-top">
        <button type="button" className="back-arrow" disabled aria-label="Back to the Card">
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <path d="M15 5l-7 7 7 7" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" />
          </svg>
        </button>
        <h1 className="ticket-title">Trade</h1>
      </div>
      <div className="ticket-grid">
        <div className="ticket-card">
          <div className="ticket-card-strip">
            <div className="ticket-thumb">
              <GlowSlab card={address} url={imageUrl} name={name} />
            </div>
            <div className="ticket-card-text">
              <span className="ticket-card-name">{name}</span>
              <SkLine width="9em" />
            </div>
          </div>
          <div className="ticket-slab">
            <GlowSlab card={address} url={imageUrl} name={name} />
          </div>
        </div>
        <div className="ticket-controls">
          <Skeleton style={{ height: 44 }} />
          {selection?.tab === "predictions" && !selection.market ? (
            <div className="predict-list pm-markets-list">
              <TicketMarketList />
            </div>
          ) : (
            <>
              <Skeleton style={{ height: 120 }} />
              <SkLine width="100%" />
              <Skeleton style={{ height: 52 }} />
            </>
          )}
        </div>
      </div>
    </div>
  );
}
