export const LAST_PACK_COOKIE = "kasor-pack";
const TAB_KEY = "kasor:pack";

export function rememberPack(code: string): void {
  // biome-ignore lint/suspicious/noDocumentCookie: one session cookie the server reads; the Cookie Store API is not in every browser
  document.cookie = `${LAST_PACK_COOKIE}=${encodeURIComponent(code)}; path=/; SameSite=Lax`;
  try {
    sessionStorage.setItem(TAB_KEY, code);
  } catch {}
}

export function readLastPack(): string | undefined {
  try {
    const tab = sessionStorage.getItem(TAB_KEY);
    if (tab) return tab;
  } catch {}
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
