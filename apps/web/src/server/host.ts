import { getCloudflareContext } from "@opennextjs/cloudflare";
import type { DripStore } from "./drip";
import type { Limit, LimitResult } from "./limiter";

/** What a host with more than one instance gives the server to count in: Durable Objects, on Cloudflare. */
export type SharedObjects = {
  limit(name: string, limit: Limit): Promise<LimitResult>;
  drip?: DripStore;
};

type Namespace<T> = { idFromName(name: string): unknown; get(id: unknown): T };
export type Bindings = {
  RATE_LIMIT?: Namespace<{ hit(limit: Limit): Promise<LimitResult> }>;
  DRIP_LEDGER?: Namespace<DripStore>;
  ORIGIN?: { fetch(request: Request): Promise<Response> };
};

function hostBindings(): Bindings | undefined {
  try {
    return getCloudflareContext().env as Bindings;
  } catch {
    return undefined;
  }
}

/**
 * A Durable Object's stub belongs to the request that made it, so nothing here is kept: every call asks the request
 * it runs in for its own.
 */
export function sharedObjects(
  bindings: () => Bindings | undefined = hostBindings,
): SharedObjects | undefined {
  const limits = bindings()?.RATE_LIMIT;
  if (!limits) {
    // On Cloudflare a limit counted in one instance's memory is no limit: refuse to run without the objects.
    if (process.env.KASOR_HOST === "cloudflare") throw new Error("this Worker has no RATE_LIMIT binding");
    return undefined;
  }
  const ledger = () => {
    const namespace = bindings()?.DRIP_LEDGER;
    if (!namespace) throw new Error("this request has no drip ledger");
    return namespace.get(namespace.idFromName("drip"));
  };
  return {
    limit: (name, limit) => limits.get(limits.idFromName(name)).hit(limit),
    ...(bindings()?.DRIP_LEDGER
      ? { drip: { reserve: (ask) => ledger().reserve(ask), release: (ask) => ledger().release(ask) } }
      : {}),
  };
}

/** The Node server that owns the Purchases, the Pack Split records and the referrals, when this is the Worker. */
export function originServer(bindings: () => Bindings | undefined = hostBindings) {
  return bindings()?.ORIGIN;
}
