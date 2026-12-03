const CODE_KEY = "kasor:ref";
export const REF_LAPSE_MS = 30 * 86_400_000;

const CODE = /^[a-z0-9][a-z0-9_-]{1,31}$/;

type Store = Pick<Storage, "getItem" | "setItem" | "removeItem">;

export function parseRefCode(raw: unknown): string | undefined {
  const code = typeof raw === "string" ? raw.trim().toLowerCase() : undefined;
  return code && CODE.test(code) ? code : undefined;
}

function browserStorage(): Store | undefined {
  try {
    return typeof localStorage === "undefined" ? undefined : localStorage;
  } catch {
    return undefined;
  }
}

export function captureReferral(
  search: string,
  storage = browserStorage(),
  now = Date.now(),
): string | undefined {
  const code = parseRefCode(new URLSearchParams(search).get("ref"));
  if (!code) return undefined;
  try {
    storage?.setItem(CODE_KEY, JSON.stringify({ code, at: now }));
  } catch {}
  return code;
}

export function currentReferral(storage = browserStorage(), now = Date.now()): string | undefined {
  try {
    const kept = JSON.parse(storage?.getItem(CODE_KEY) ?? "null") as { code?: unknown; at?: unknown } | null;
    if (!kept || typeof kept.at !== "number" || now - kept.at >= REF_LAPSE_MS) return undefined;
    return parseRefCode(kept.code);
  } catch {
    return undefined;
  }
}
