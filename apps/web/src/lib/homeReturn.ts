/** The pack the Player just opened from the home screen, until that pack's screen takes it. */
let opened: string | undefined;

export function openPackFromHome(code: string) {
  opened = code;
}

/** Whether this pack's screen was opened from the home screen. Taken once, when the screen arrives. */
export function takeOpenedFromHome(code: string): boolean {
  if (opened !== code) return false;
  opened = undefined;
  return true;
}
