const KEY = "card-margin:pack";

/** The pack the Player last looked at, so Back from a pack's screen lands the carousel on the same pack. */
export function rememberPack(code: string): void {
  try {
    sessionStorage.setItem(KEY, code);
  } catch {
    // No storage (a private window): the carousel then opens on its first pack.
  }
}

export function readLastPack(): string | undefined {
  try {
    return sessionStorage.getItem(KEY) ?? undefined;
  } catch {
    return undefined;
  }
}
