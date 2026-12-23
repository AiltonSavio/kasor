const KEY = "kasor:game-results-seen";
const KEPT = 20;
function seen(): string[] {
  try {
    const read: unknown = JSON.parse(localStorage.getItem(KEY) ?? "[]");
    return Array.isArray(read) ? read : [];
  } catch {
    return [];
  }
}
/** Notes on this device that a game's end was on screen, so it is not announced again. */
export function noteResultSeen(id: string) {
  try {
    localStorage.setItem(KEY, JSON.stringify([...seen().filter((s) => s !== id), id].slice(-KEPT)));
  } catch {}
}
export const resultSeen = (id: string) => seen().includes(id);
