// The split screen's "Borrow & take" button (ticket 77) presses the Card's seat ticket for the Player, so they press once.
// It lives in this page's memory, is claimed by the Card screen the moment it arrives (an arrival abandoned forgets it), and
// carries the price the split screen showed (the ticket presses only at that price) and the Card's picture (the wait shows it
// at once). A link or a reload never starts a borrow.
import type { SeatTarget } from "./types";

const PRESS_FOR_MS = 30_000;
/** What the split screen pressed with: the price it showed, and the Card's picture and name for the wait. */
export type Press = { price: bigint; imageUrl?: string; name: string };
let pressed: { key: string; press: Press; at: number } | undefined;

const keyOf = (card: string, seat: SeatTarget) =>
  JSON.stringify(
    "split" in seat ? [card, seat.split, seat.answer] : [card, seat.machine, seat.question, seat.answer],
  );

export function pressOnArrival(card: string, seat: SeatTarget, press: Press, now = Date.now()) {
  pressed = { key: keyOf(card, seat), press, at: now };
}

const hitFor = (card: string, seat: SeatTarget, now: number) =>
  pressed !== undefined && pressed.key === keyOf(card, seat) && now - pressed.at < PRESS_FOR_MS
    ? pressed.press
    : undefined;

/** The press for this Card and seat, left in place: the Card screen's first frame shows its wait before the claim. */
export function peekPress(card: string, seat: SeatTarget, now = Date.now()): Press | undefined {
  return hitFor(card, seat, now);
}

/** What the split screen pressed for this Card and seat a moment ago, once: a second claim finds nothing. */
export function claimPress(card: string, seat: SeatTarget, now = Date.now()): Press | undefined {
  const press = hitFor(card, seat, now);
  pressed = undefined;
  return press;
}
