/** Asks this app's server for the starter funds (devnet SOL and USDC). Devnet sandbox only. */
export async function requestStarterFunds(
  wallet: string,
): Promise<{ ok: true } | { ok: false; message: string }> {
  try {
    const res = await fetch("/api/drip", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ wallet }),
    });
    const body = (await res.json().catch(() => ({}))) as { status?: string; message?: string };
    if (res.ok && body.status === "dripped") return { ok: true };
    return { ok: false, message: body.message ?? "Starter funds are not available right now." };
  } catch {
    return { ok: false, message: "Could not reach the server for starter funds." };
  }
}
