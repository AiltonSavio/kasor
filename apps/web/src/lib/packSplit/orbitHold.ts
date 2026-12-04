/**
 * What holds a split's turning seats still: a mouse over them, or the keyboard's focus on one, so a moving seat can be
 * pressed. A touch holds nothing: a tapped seat keeps the focus and a phone's hover never ends.
 */
export type OrbitHold = { hovered: boolean; keyboard: boolean };

export type OrbitEvent =
  | { type: "pointerenter" | "pointerleave"; pointer: PointerEvent["pointerType"] }
  | { type: "focus"; keyboardInside: boolean };

export function orbitHoldAfter(hold: OrbitHold, event: OrbitEvent): OrbitHold {
  if (event.type === "focus") return { ...hold, keyboard: event.keyboardInside };
  if (event.pointer !== "mouse") return hold;
  return { ...hold, hovered: event.type === "pointerenter" };
}

export const orbitHeld = (hold: OrbitHold) => hold.hovered || hold.keyboard;
