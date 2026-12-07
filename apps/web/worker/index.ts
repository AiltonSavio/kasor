import { DurableObject } from "cloudflare:workers";
import app from "../.open-next/worker.js";
import { HIDE_ATTRIBUTE } from "../src/lib/hidden";
import type { Pack } from "../src/lib/packs";
import {
  answerPackList,
  type Catalogue,
  catalogueKeeper,
  catalogueMemory,
} from "../src/server/catalogueStore";
import { type DripAsk, releaseDrip, reserveDrip } from "../src/server/drip";
import type { Namespace, PublicReadsStub } from "../src/server/host";
import { hitStored, type Limit } from "../src/server/limiter";
import { type Probe, readStoredProbes, recordStoredProbe } from "../src/server/probeStore";
import { afterAnswer } from "./afterAnswer";
import { serve } from "./entry";
import { marketAnswers } from "./marketAnswers";
import { fromEdge, marketPath } from "./publicCache";

type Env = {
  PUBLIC_READS: Namespace<PublicReadsStub>;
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

/** Shared display data only. One named object owns the last complete catalogue across deploys. */
export class PublicReads extends DurableObject {
  private keeper = catalogueKeeper({
    read: () => this.ctx.storage.get<Catalogue>("catalogue"),
    write: (list) => this.ctx.storage.put("catalogue", list),
  });

  private marketAnswer = marketAnswers();

  market(path: string) {
    if (!marketPath(path)) throw new Error("Invalid market path");
    return this.marketAnswer(() => {
      console.info("market-chain-read", path);
      return app.fetch(new Request(`https://kasor.internal${path}`), this.env, this.ctx);
    });
  }

  /** The list, and whether the caller is to rebuild it. The build runs in the caller's Worker, never in this object. */
  async catalogue() {
    const started = Date.now();
    const read = await this.keeper.read();
    return { ...read, objectMs: Date.now() - started };
  }

  catalogueBuilt(list: Catalogue) {
    return this.keeper.built(list);
  }

  catalogueFailed() {
    return this.keeper.failed();
  }
}

export default {
  async fetch(
    request: Request & { cf?: { country?: string | null } },
    env: Env,
    ctx: { waitUntil(work: Promise<unknown>): void },
  ) {
    const started = Date.now();
    const network = env.NEXT_PUBLIC_NETWORK;
    if (network !== "devnet" && network !== "mainnet") {
      return new Response("NEXT_PUBLIC_NETWORK is not set on this Worker.", { status: 500 });
    }
    const origin = env.ORIGIN;
    const response = await serve(request, {
      network,
      country: request.cf?.country ?? undefined,
      visitor: request.headers.get("cf-connecting-ip") ?? undefined,
      app: (forwarded) => {
        const path = new URL(forwarded.url).pathname;
        if (forwarded.method === "GET" && marketPath(path)) {
          return env.PUBLIC_READS.get(env.PUBLIC_READS.idFromName(path))
            .market(path)
            .catch(() =>
              Response.json(
                { error: "Markets could not be read." },
                { status: 503, headers: { "cache-control": "no-store", "retry-after": "1" } },
              ),
            );
        }
        if (forwarded.method === "GET" && path === "/api/packs") return packList(env, ctx);
        return app.fetch(forwarded, env, ctx);
      },
      shared: (forwarded, read) =>
        fromEdge(forwarded, read, (caches as CacheStorage & { default: Cache }).default, (work) =>
          ctx.waitUntil(work),
        ),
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
    if (new URL(request.url).pathname === "/api/packs")
      answer.headers.append("server-timing", `worker;dur=${Date.now() - started}`);
    return answer;
  },
};

/** This Worker instance's copy of the last pack list it read, so a visitor past the edge does not wait on an idle store. */
const packMemory = catalogueMemory();

/**
 * The pack list from this instance's copy, or from the shared store when it has none young enough, without starting
 * Next: an instance that has not run the app yet would otherwise load all of it first. Only a visitor handed the rebuild
 * runs the app, after its answer is sent.
 */
async function packList(env: Env, ctx: { waitUntil(work: Promise<unknown>): void }) {
  const store = () => env.PUBLIC_READS.get(env.PUBLIC_READS.idFromName("catalogue"));
  const timings: string[] = [];
  let answered = false;
  const answer = await answerPackList(() =>
    packMemory.read(
      {
        read: async () => {
          const started = Date.now();
          const read = await store().catalogue();
          if (!answered)
            timings.push(
              `store;dur=${Date.now() - started}${read.rebuild ? ';desc="rebuild"' : ""}`,
              ...(read.objectMs === undefined ? [] : [`object;dur=${read.objectMs}`]),
            );
          return read;
        },
        built: (list) => store().catalogueBuilt(list),
        failed: () => store().catalogueFailed(),
      },
      async () => {
        const answer = await app.fetch(
          new Request("https://kasor.internal/api/internal/catalogue"),
          env,
          ctx,
        );
        if (!answer.ok) throw new Error(`Catalogue build answered ${answer.status}`);
        return (await answer.json()) as Pack[];
      },
      afterAnswer((work) => ctx.waitUntil(work)),
    ),
  );
  answered = true;
  const timed = new Response(answer.body, answer);
  timed.headers.set("server-timing", timings.length ? timings.join(", ") : "memory");
  return timed;
}
