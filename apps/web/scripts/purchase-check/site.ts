/**
 * The site a purchase check runs against, reached the way a browser reaches it: the page's own modules ask for paths
 * on "this site", so `fetch` is given the site's address for them, and every Pack reservation the site answers with is
 * written down so it can be released.
 */
export type Network = "devnet" | "mainnet";

export type Site = {
  base: string;
  network: Network;
  /** Purchases reserved through this site since the last `release`. */
  reserved: () => string[];
  /** Site requests made so far: "POST /api/cc/generatePack 200". */
  traffic: () => string[];
};

export async function networkOf(base: string): Promise<Network> {
  const home = await fetch(`${base}/`, { redirect: "manual", signal: AbortSignal.timeout(60_000) });
  if (home.status === 451) throw new Error(`${base} refuses this machine's country (451).`);
  const named = home.headers.get("x-kasor-network");
  if (named === "devnet" || named === "mainnet") return named;
  // A dev server has no Worker in front to name its network: the purchase route refuses the one it is not on.
  const refuses = async (network: Network) => {
    const probe = await fetch(
      `${base}/api/purchases?wallet=11111111111111111111111111111111&network=${network}`,
      { signal: AbortSignal.timeout(60_000) },
    );
    return ((await probe.json().catch(() => ({}))) as { code?: string }).code === "WRONG_NETWORK";
  };
  const [mainnet, devnet] = [await refuses("mainnet"), await refuses("devnet")];
  if (mainnet === devnet)
    throw new Error(`${base} does not say which network it is on. Name it with --network.`);
  return mainnet ? "devnet" : "mainnet";
}

/** Points the page's modules at `base`. Call before importing any of them. */
export function openSite(base: string, network: Network): Site {
  const plain = globalThis.fetch;
  const reserved = new Set<string>();
  const traffic: string[] = [];
  // What a browser keeps on the device lasts for this run only.
  const kept = new Map<string, string>();
  const storage = {
    getItem: (key: string) => kept.get(key) ?? null,
    setItem: (key: string, value: string) => void kept.set(key, String(value)),
    removeItem: (key: string) => void kept.delete(key),
  };
  Object.assign(globalThis, { localStorage: storage, sessionStorage: storage });
  process.env.NEXT_PUBLIC_NETWORK = network;
  // The browser reads the chain through the site's own proxy; so does this.
  process.env.NEXT_PUBLIC_RPC_URL = `${base}/api/rpc`;
  globalThis.fetch = async (input, init) => {
    const relative = typeof input === "string" && input.startsWith("/");
    const response = await plain(relative ? `${base}${input}` : input, init);
    const url = new URL(
      typeof input === "string" ? (relative ? `${base}${input}` : input) : (input as Request).url,
    );
    if (url.origin !== new URL(base).origin || url.pathname === "/api/rpc") return response;
    traffic.push(`${init?.method ?? "GET"} ${url.pathname} ${response.status}`);
    if (url.pathname === "/api/cc/generatePack" && response.status === 200) {
      const body = (await response
        .clone()
        .json()
        .catch(() => ({}))) as { purchase?: { id?: unknown } };
      if (typeof body.purchase?.id === "string") reserved.add(body.purchase.id);
    }
    return response;
  };
  return {
    base,
    network,
    reserved: () => {
      const ids = [...reserved];
      reserved.clear();
      return ids;
    },
    traffic: () => traffic,
  };
}

/** One JSON-RPC call through the site's proxy, as the browser makes it. */
export async function rpcCall<T>(base: string, method: string, params: unknown): Promise<T> {
  const response = await fetch(`${base}/api/rpc`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    signal: AbortSignal.timeout(25_000),
  });
  const body = (await response.json().catch(() => ({}))) as { result?: T; error?: { message?: string } };
  if (body.error || body.result === undefined)
    throw new Error(`${method} failed: ${body.error?.message ?? response.status}`);
  return body.result;
}
