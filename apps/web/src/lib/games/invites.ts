const KEY = "kasor:room-invites";
const KEPT = 20;
type Invites = Record<string, string>;
// For a browser that keeps nothing: the link still lasts as long as the page.
let known: Invites = {};
function saved(): Invites {
  try {
    const read: unknown = JSON.parse(localStorage.getItem(KEY) ?? "{}");
    return { ...(read && typeof read === "object" ? (read as Invites) : {}), ...known };
  } catch {
    return known;
  }
}
/** Keeps the secret of a room's invite link on this device. The server has only its digest and cannot say it again. */
export function keepInvite(id: string, secret: string) {
  known = Object.fromEntries(
    [...Object.entries(saved()).filter(([k]) => k !== id), [id, secret]].slice(-KEPT),
  );
  try {
    localStorage.setItem(KEY, JSON.stringify(known));
  } catch {
    // `known` has it.
  }
}
export function keptInvite(id: string): string {
  const secret = saved()[id];
  return typeof secret === "string" && /^[a-f0-9]{32}$/.test(secret) ? secret : "";
}
