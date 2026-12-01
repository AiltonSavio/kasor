// The split screen's "Borrow & take" button (ticket 77) presses the Card's seat ticket for the Player, so they press once.
// It lives in this page's memory, is claimed by the Card screen the moment it arrives (an arrival abandoned forgets it), and
// carries the price the split screen showed: the ticket presses only at that price. A link or a reload never starts a borrow.
import type { SeatTarget } from "./types";

const PRESS_FOR_MS = 30_000;
let pressed: { key: string; price: bigint; at: number } | undefined;

const keyOf = (card: string, seat: SeatTarget) =>
  JSON.stringify(
    "split" in seat ? [card, seat.split, seat.answer] : [card, seat.machine, seat.question, seat.answer],
  );

export function pressOnArrival(card: string, seat: SeatTarget, price: bigint, now = Date.now()) {
  pressed = { key: keyOf(card, seat), price, at: now };
}

/** The price the split screen showed for this Card and seat a moment ago, once: a second claim finds nothing. */
export function claimPress(card: string, seat: SeatTarget, now = Date.now()): bigint | undefined {
  const hit = pressed !== undefined && pressed.key === keyOf(card, seat) && now - pressed.at < PRESS_FOR_MS;
  const price = hit ? pressed?.price : undefined;
  pressed = undefined;
  return price;
}
