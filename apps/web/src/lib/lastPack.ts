/**
 * The pack the Player last looked at, so the main page opens on it. Two records: a cookie for the browser session, which the
 * server reads to draw the first HTML on that pack (ticket 59), and this tab's own, which Back uses, so another tab that moved
 * since does not move this one.
 */
export const LAST_PACK_COOKIE = "card-margin-pack";
const TAB_KEY = "card-margin:pack";

export function rememberPack(code: string): void {
  // biome-ignore lint/suspicious/noDocumentCookie: one session cookie the server reads; the Cookie Store API is not in every browser
  document.cookie = `${LAST_PACK_COOKIE}=${encodeURIComponent(code)}; path=/; SameSite=Lax`;
  try {
    sessionStorage.setItem(TAB_KEY, code);
  } catch {
    // No storage (a private window): the cookie still holds it.
  }
}

/** This tab's last pack, else the session's. The server reads the request's cookie instead, which Next has already decoded. */
export function readLastPack(): string | undefined {
  try {
    const tab = sessionStorage.getItem(TAB_KEY);
    if (tab) return tab;
  } catch {
    // No storage: the cookie.
  }
  const value = document.cookie
    .split("; ")
    .find((c) => c.startsWith(`${LAST_PACK_COOKIE}=`))
    ?.slice(LAST_PACK_COOKIE.length + 1);
  if (!value) return undefined;
  try {
    return decodeURIComponent(value);
  } catch {
    return undefined;
  }
}
