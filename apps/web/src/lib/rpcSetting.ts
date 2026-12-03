/** Mainnet has no public fallback: the public endpoint rate-limits a real app's traffic, so a mainnet build is given its own. */
export const MAINNET_RPC_MISSING =
  "A mainnet build needs RPC_UPSTREAM_URL (or NEXT_PUBLIC_RPC_URL): it has no public fallback, because the public endpoint rate-limits a real app's traffic.";

/** Why this build has no RPC, or undefined when it has one. next.config.ts refuses to build or start without it. */
export function missingRpc(env: Record<string, string | undefined>): string | undefined {
  if (env.NEXT_PUBLIC_NETWORK !== "mainnet" || env.RPC_UPSTREAM_URL || env.NEXT_PUBLIC_RPC_URL)
    return undefined;
  return MAINNET_RPC_MISSING;
}
