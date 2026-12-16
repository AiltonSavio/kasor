import { type TicketSelection, ticketPath } from "./ticketAddress";

/**
 * A press made on another screen (a Pack Split seat) for a Card's ticket: the ticket presses it
 * on arrival, so the Player sees one action. It is keyed by the ticket's address, so only an arrival at exactly that
 * seat takes it.
 */
export type PressTarget = Extract<TicketSelection, { tab: "seat" }>;
/** What the arrival wait shows before the ticket has read the Card: the amount and the Card. */
export type Press = { price: bigint; imageUrl?: string; name: string };

const PRESS_FOR_MS = 30_000;
let pressed: { key: string; press: Press; at: number } | undefined;

export function pressTarget(selection: TicketSelection | undefined): PressTarget | undefined {
  if (selection?.tab === "seat") return selection;
  return undefined;
}

const keyOf = (card: string, selection: TicketSelection) => {
  const target = pressTarget(selection);
  return target && ticketPath(card, target);
};

export function pressOnArrival(card: string, target: PressTarget, press: Press, now = Date.now()) {
  pressed = { key: ticketPath(card, target), press, at: now };
}

const hitFor = (card: string, selection: TicketSelection, now: number) => {
  const key = keyOf(card, selection);
  return key !== undefined && pressed?.key === key && now - pressed.at < PRESS_FOR_MS
    ? pressed.press
    : undefined;
};

export function peekPress(card: string, selection: TicketSelection, now = Date.now()): Press | undefined {
  return hitFor(card, selection, now);
}

export function claimPress(card: string, selection: TicketSelection, now = Date.now()): Press | undefined {
  const press = hitFor(card, selection, now);
  pressed = undefined;
  return press;
}
