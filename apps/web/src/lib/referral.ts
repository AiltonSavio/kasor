/**
 * Referral attribution (ticket 43). A visit with `?ref=<code>` keeps the code in this browser; the pack reservation and the
 * Draw's attestation carry it, and the server binds it to that exact Purchase or Draw (server/referrals).
 */

const CODE_KEY = "kasor:ref";
/** A code lapses this long after the visit that brought it. */
export const REF_LAPSE_MS = 30 * 86_400_000;

/** A streamer's or partner's handle: 2 to 32 letters, digits, `_` or `-`, starting with a letter or digit. */
const CODE = /^[a-z0-9][a-z0-9_-]{1,31}$/;

type Store = Pick<Storage, "getItem" | "setItem" | "removeItem">;

export function parseRefCode(raw: string | null | undefined): string | undefined {
  const code = raw?.trim().toLowerCase();
  return code && CODE.test(code) ? code : undefined;
}

function browserStorage(): Store | undefined {
  try {
    return typeof localStorage === "undefined" ? undefined : localStorage;
  } catch {
    return undefined;
  }
}

/** Keeps the address's valid code, replacing any earlier one; a missing or bad code keeps what there was. */
export function captureReferral(
  search: string,
  storage = browserStorage(),
  now = Date.now(),
): string | undefined {
  const code = parseRefCode(new URLSearchParams(search).get("ref"));
  if (!code) return undefined;
  try {
    storage?.setItem(CODE_KEY, JSON.stringify({ code, at: now }));
  } catch {
    // storage refused: the visit is simply not attributed
  }
  return code;
}

/** The code this browser is attributed to now, if one was kept and has not lapsed. */
export function currentReferral(storage = browserStorage(), now = Date.now()): string | undefined {
  try {
    const kept = JSON.parse(storage?.getItem(CODE_KEY) ?? "null") as { code?: unknown; at?: unknown } | null;
    if (!kept || typeof kept.at !== "number" || now - kept.at >= REF_LAPSE_MS) return undefined;
    return parseRefCode(typeof kept.code === "string" ? kept.code : undefined);
  } catch {
    return undefined;
  }
}
