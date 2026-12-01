/**
 * The pack the Player last looked at, so the main page opens on it: after Back from a pack's screen, and after a reload. A cookie
 * for the browser session, so the server draws the page on that pack from its first HTML (ticket 59).
 */
export const LAST_PACK_COOKIE = "card-margin-pack";

export function rememberPack(code: string): void {
  // biome-ignore lint/suspicious/noDocumentCookie: one session cookie the server reads; the Cookie Store API is not in every browser
  document.cookie = `${LAST_PACK_COOKIE}=${encodeURIComponent(code)}; path=/; SameSite=Lax`;
}

/** The last pack from its cookie value (the server reads it from the request, already decoded). */
function lastPackFrom(value: string | undefined): string | undefined {
  if (!value) return undefined;
  try {
    return decodeURIComponent(value);
  } catch {
    return undefined;
  }
}

export function readLastPack(): string | undefined {
  const entry = document.cookie.split("; ").find((c) => c.startsWith(`${LAST_PACK_COOKIE}=`));
  return lastPackFrom(entry?.slice(LAST_PACK_COOKIE.length + 1));
}
