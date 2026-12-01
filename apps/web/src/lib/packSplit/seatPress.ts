// The split screen's "Borrow & take" button (ticket 77) presses the Card's seat ticket once it has read its terms, so the
// Player presses one button. Kept in this page's memory for a short while only: a link or a reload never starts a borrow,
// and shows the ticket's own button instead.
import type { SeatTarget } from "./types";

const PRESS_FOR_MS = 60_000;
let pressed: { key: string; at: number } | undefined;

const keyOf = (card: string, seat: SeatTarget) =>
  JSON.stringify(
    "split" in seat ? [card, seat.split, seat.answer] : [card, seat.machine, seat.question, seat.answer],
  );

export function pressOnArrival(card: string, seat: SeatTarget, now = Date.now()) {
  pressed = { key: keyOf(card, seat), at: now };
}

/** Whether the split screen pressed this seat for this Card a moment ago; `take` forgets it, so it starts one borrow. */
export function pressedOnArrival(card: string, seat: SeatTarget, now = Date.now(), take = false): boolean {
  const hit = pressed !== undefined && pressed.key === keyOf(card, seat) && now - pressed.at < PRESS_FOR_MS;
  if (hit && take) pressed = undefined;
  return hit;
}
