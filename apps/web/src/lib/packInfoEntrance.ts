export type EntranceState = { prev?: string; animFor?: string };

export function nextEntrance(state: EntranceState, code: string): { state: EntranceState; animate: boolean } {
  const animFor = state.prev !== undefined && state.prev !== code ? code : state.animFor;
  return { state: { prev: code, animFor }, animate: animFor === code };
}
