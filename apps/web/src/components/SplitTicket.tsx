import type { ReactNode } from "react";
import { formatWait } from "@/lib/packSplit/view";
import { AnswerLabel } from "./AnswerLabel";
import { SeatToken } from "./SeatToken";
import "./split-seats.css";

/** What a seat's ticket says: the answer on its face, the price and what can be done with it on its stub. */
export function SplitTicket({
  label,
  price,
  note,
  mark,
  token,
}: {
  label: string;
  price: string;
  note: ReactNode;
  /** The round mark in the corner: ticked for a seat that is picked or taken, empty for one that can be picked. */
  mark?: "ticked" | "empty";
  /** The token a taken seat plays for, whose logo stands in the mark's place. */
  token?: string;
}) {
  return (
    <>
      <span className="split-ticket-face">
        <AnswerLabel className="split-ticket-label" label={label} />
        {token ? (
          <SeatToken mint={token} />
        ) : mark ? (
          <span className="split-ticket-mark" data-mark={mark} aria-hidden="true">
            <svg width="13" height="13" viewBox="0 0 16 16" fill="none" aria-hidden="true">
              <path
                d="m3 8.5 3.2 3L13 4.8"
                stroke="currentColor"
                strokeWidth="2.2"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          </span>
        ) : null}
      </span>
      <span className="split-ticket-stub">
        <span className="split-ticket-price">{price}</span>
        <span className="split-ticket-note">{note}</span>
      </span>
    </>
  );
}

/** How full a Split is: in words, as one bar per seat, and the time it has left. */
export function SeatCount({ taken, of, left }: { taken: number; of: number; left?: number | undefined }) {
  return (
    <>
      <span>
        {taken} of {of} taken
      </span>
      <span className="split-pips" aria-hidden="true">
        {Array.from({ length: of }, (_, seat) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: the bars are alike and never move.
          <i key={seat} data-filled={seat < taken || undefined} />
        ))}
      </span>
      {left !== undefined ? <strong className="split-countdown">{formatWait(left)} left</strong> : null}
    </>
  );
}
