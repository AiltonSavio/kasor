import type { SeatTarget } from "./types";

const PRESS_FOR_MS = 30_000;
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

export function peekPress(card: string, seat: SeatTarget, now = Date.now()): Press | undefined {
  return hitFor(card, seat, now);
}

export function claimPress(card: string, seat: SeatTarget, now = Date.now()): Press | undefined {
  const press = hitFor(card, seat, now);
  pressed = undefined;
  return press;
}
