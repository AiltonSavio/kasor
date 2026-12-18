import { getCloudflareContext } from "@opennextjs/cloudflare";
import type { Catalogue, CatalogueRead } from "./catalogueStore";
import type { DripStore } from "./drip";
import type { Limit, LimitResult } from "./limiter";
import type { SharedProbes } from "./probeStore";

/** What a host with more than one instance gives the server to count in: Durable Objects, on Cloudflare. */
export type SharedObjects = {
  limit(name: string, limit: Limit): Promise<LimitResult>;
  drip?: DripStore;
  probes?: SharedProbes;
};

export type PublicReadsStub = {
  /** `objectMs`: the time spent inside the object, for the answer's Server-Timing. */
  catalogue(): Promise<CatalogueRead & { objectMs?: number }>;
  catalogueBuilt(list: Catalogue): Promise<void>;
  catalogueFailed(): Promise<void>;
};
export type Namespace<T> = { idFromName(name: string): unknown; get(id: unknown): T };
export type Bindings = {
  PUBLIC_READS?: Namespace<PublicReadsStub>;
  RATE_LIMIT?: Namespace<{ hit(limit: Limit): Promise<LimitResult> }>;
  DRIP_LEDGER?: Namespace<DripStore>;
  PACK_PROBES?: Namespace<SharedProbes>;
  ORIGIN_SHARED_SECRET?: string;
  ORIGIN?: { fetch(request: Request): Promise<Response> };
  /** The Worker's own static files (`public/`). */
  ASSETS?: { fetch(request: Request): Promise<Response> };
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
  /** The one object named `name`, asked of the running request every call. */
  const only =
    <T>(namespace: () => Namespace<T> | undefined, name: string) =>
    (): T => {
      const objects = namespace();
      if (!objects) throw new Error(`this request has no ${name} object`);
      return objects.get(objects.idFromName(name));
    };
  const ledger = only(() => bindings()?.DRIP_LEDGER, "drip");
  const probes = only(() => bindings()?.PACK_PROBES, "probes");
  return {
    limit: (name, limit) => limits.get(limits.idFromName(name)).hit(limit),
    ...(bindings()?.DRIP_LEDGER
      ? { drip: { reserve: (ask) => ledger().reserve(ask), release: (ask) => ledger().release(ask) } }
      : {}),
    ...(bindings()?.PACK_PROBES
      ? { probes: { read: () => probes().read(), record: (code, probe) => probes().record(code, probe) } }
      : {}),
  };
}

/** The Node server that owns the Purchases, the Pack Split records and the referrals, when this is the Worker. */
export function originServer(bindings: () => Bindings | undefined = hostBindings) {
  const env = bindings();
  const origin = env?.ORIGIN;
  const secret = env?.ORIGIN_SHARED_SECRET;
  if (!origin || !secret) return origin;
  return {
    fetch(request: Request) {
      const headers = new Headers(request.headers);
      headers.set("x-kasor-origin-auth", secret);
      return origin.fetch(new Request(request, { headers }));
    },
  };
}

/** The Worker's own static files, or undefined on a Node server, which serves them over HTTP. */
export const staticAssets = () => hostBindings()?.ASSETS;

export function publicCatalogue() {
  const objects = hostBindings()?.PUBLIC_READS;
  if (!objects && process.env.KASOR_HOST === "cloudflare") throw new Error("Missing PUBLIC_READS binding");
  return objects?.get(objects.idFromName("catalogue"));
}
