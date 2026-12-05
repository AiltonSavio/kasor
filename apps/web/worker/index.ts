import { DurableObject } from "cloudflare:workers";
import app from "../.open-next/worker.js";
import { HIDE_ATTRIBUTE } from "../src/lib/hidden";
import { type DripAsk, releaseDrip, reserveDrip } from "../src/server/drip";
import { hitStored, type Limit } from "../src/server/limiter";
import { type Probe, readStoredProbes, recordStoredProbe } from "../src/server/probeStore";
import { serve } from "./entry";

type Env = {
  NEXT_PUBLIC_NETWORK?: string;
  /** The Node server that owns the Purchases and the Pack Split records, reached through a Cloudflare Tunnel. */
  ORIGIN?: { fetch(request: Request): Promise<Response> };
};

/** One limiter key's hits (`server/limiter.ts`): the Attestor's limits hold whichever instance serves the request. */
export class RateLimit extends DurableObject {
  hit(limit: Limit) {
    return hitStored(this.ctx.storage, Date.now(), limit);
  }

  async alarm() {
    await this.ctx.storage.deleteAll();
  }
}

/** The starter drip's record of funded wallets (`server/drip.ts`). It outlives every deploy. */
export class DripLedger extends DurableObject {
  reserve(ask: DripAsk) {
    return reserveDrip(this.ctx.storage, ask);
  }

  release(ask: DripAsk) {
    return releaseDrip(this.ctx.storage, ask);
  }
}

/** Every instance's pack probe answers (`server/probeStore.ts`), so no instance asks again what another already asked. */
export class PackProbes extends DurableObject {
  read() {
    return readStoredProbes(this.ctx.storage);
  }

  record(code: string, probe: Probe) {
    return recordStoredProbe(this.ctx.storage, code, probe);
  }
}

export default {
  async fetch(request: Request & { cf?: { country?: string | null } }, env: Env, ctx: unknown) {
    const network = env.NEXT_PUBLIC_NETWORK;
    if (network !== "devnet" && network !== "mainnet") {
      return new Response("NEXT_PUBLIC_NETWORK is not set on this Worker.", { status: 500 });
    }
    const origin = env.ORIGIN;
    const response = await serve(request, {
      network,
      country: request.cf?.country ?? undefined,
      visitor: request.headers.get("cf-connecting-ip") ?? undefined,
      app: (forwarded) => app.fetch(forwarded, env, ctx),
      ...(origin
        ? {
            origin: (forwarded) => {
              const { pathname, search } = new URL(forwarded.url);
              return origin.fetch(new Request(`http://origin${pathname}${search}`, forwarded));
            },
          }
        : {}),
      mark: (page, hide) =>
        new HTMLRewriter()
          .on("html", {
            element(html) {
              html.setAttribute(HIDE_ATTRIBUTE, hide.join(" "));
            },
          })
          .transform(page),
    });
    const answer = new Response(response.body, response);
    answer.headers.set("x-kasor-network", network);
    return answer;
  },
};
