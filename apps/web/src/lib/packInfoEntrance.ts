export type EntranceState = { prev?: string; animFor?: string };

/**
 * Whether the pack's name and Rip button slide in (8 px, 220 ms). They do when the Player moves to another pack, not when the
 * first pack's real content replaces its skeleton: the skeleton already stands where the content lands, so sliding the content
 * in from 8 px lower makes the title and the Rip button jump.
 */
export function nextEntrance(state: EntranceState, code: string): { state: EntranceState; animate: boolean } {
  const animFor = state.prev !== undefined && state.prev !== code ? code : state.animFor;
  return { state: { prev: code, animFor }, animate: animFor === code };
}
