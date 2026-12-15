/** The pack the Player just opened from the home screen, until that pack's screen takes it. */
let opened: string | undefined;

export function openPackFromHome(code: string) {
  opened = code;
  // The router resets scroll on the way back. Only this history entry should restore it.
  if (window.scrollY > 0) {
    history.replaceState({ ...history.state, packReturn: { code, top: window.scrollY } }, "");
  }
}

/** Whether this pack's screen was opened from the home screen. Taken once, when the screen arrives. */
export function takeOpenedFromHome(code: string): boolean {
  if (opened !== code) return false;
  opened = undefined;
  return true;
}

export function restorePackScroll(code: string) {
  const { packReturn, ...state } = history.state ?? {};
  if (packReturn?.code !== code) return;
  history.replaceState(state, "");
  window.scrollTo({ top: packReturn.top, behavior: "instant" });
}
