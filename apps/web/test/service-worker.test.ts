import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { runInNewContext } from "node:vm";
import { describe, expect, it } from "vitest";

const WEB = join(import.meta.dirname, "..");
const SW_SOURCE = readFileSync(join(WEB, "public/sw.js"), "utf8");
const ORIGIN = "https://kasor.example";

/** What the worker keeps for offline: the page and the one font it draws its heading in. */
const OFFLINE_FILES = ["/offline.html", "/fonts/instrument-serif-latin.woff2"];

/** The cache name `public/sw.js` declares. */
function cacheName(): string {
  const match = /const OFFLINE_CACHE = "([^"]+)";/.exec(SW_SOURCE);
  if (!match?.[1]) throw new Error("public/sw.js declares no OFFLINE_CACHE");
  return match[1];
}

type Listener = (event: unknown) => void;

/** Runs `public/sw.js` against a fake service worker global, a fake Cache Storage and a fake network. */
function loadWorker(network: (request: FakeRequest) => Promise<FakeResponse>) {
  const listeners = new Map<string, Listener>();
  const stores = new Map<string, Map<string, FakeResponse>>();
  const writes: string[] = [];
  const store = (name: string) => {
    let entries = stores.get(name);
    if (!entries) {
      entries = new Map();
      stores.set(name, entries);
    }
    const cache = {
      put: async (key: string | FakeRequest, response: FakeResponse) => {
        const url = typeof key === "string" ? new URL(key, ORIGIN).href : key.url;
        writes.push(url);
        cache.entries.set(url, response);
      },
      addAll: async (requests: (string | FakeRequest)[]) => {
        for (const r of requests) {
          const request = typeof r === "string" ? new FakeRequest(r) : r;
          await cache.put(request, await network(request));
        }
      },
      match: async (key: string | FakeRequest) =>
        cache.entries.get(typeof key === "string" ? new URL(key, ORIGIN).href : key.url),
      entries,
    };
    return cache;
  };
  const caches = {
    open: async (name: string) => store(name),
    keys: async () => [...stores.keys()],
    delete: async (name: string) => stores.delete(name),
    match: async (key: string | FakeRequest) => {
      for (const name of stores.keys()) {
        const hit = await store(name).match(key);
        if (hit) return hit;
      }
      return undefined;
    },
  };
  const self = {
    location: new URL(`${ORIGIN}/sw.js`),
    addEventListener: (type: string, listener: Listener) => listeners.set(type, listener),
    skipWaiting: async () => {},
    clients: { claim: async () => {} },
    registration: { navigationPreload: { enable: async () => {} } },
  };
  runInNewContext(SW_SOURCE, {
    self,
    caches,
    fetch: network,
    URL,
    Request: FakeRequest,
    Response: FakeResponse,
    Promise,
  });

  /** Dispatches an event that has `waitUntil`, and resolves once its work is done. */
  async function lifecycle(type: "install" | "activate") {
    const work: Promise<unknown>[] = [];
    listeners.get(type)?.({ waitUntil: (p: Promise<unknown>) => work.push(p) });
    await Promise.all(work);
  }

  /** Dispatches a fetch: `undefined` when the worker left it to the browser, else what it answered. */
  async function fetchEvent(
    request: FakeRequest,
    preloaded?: FakeResponse,
  ): Promise<FakeResponse | undefined> {
    let answer: Promise<FakeResponse> | undefined;
    listeners.get("fetch")?.({
      request,
      preloadResponse: Promise.resolve(preloaded),
      respondWith: (p: Promise<FakeResponse>) => {
        answer = p;
      },
      waitUntil: () => {},
    });
    return answer ? await answer : undefined;
  }

  return { lifecycle, fetchEvent, writes, stores };
}

class FakeRequest {
  readonly url: string;
  constructor(
    url: string,
    readonly init: { method?: string; mode?: string; cache?: string } = {},
  ) {
    this.url = new URL(url, ORIGIN).href;
  }
  get method() {
    return this.init.method ?? "GET";
  }
  get mode() {
    return this.init.mode ?? "cors";
  }
}

class FakeResponse {
  constructor(readonly body: string) {}
}

const online = async (request: FakeRequest) => new FakeResponse(`network:${new URL(request.url).pathname}`);
const offline = async (): Promise<FakeResponse> => {
  throw new TypeError("Failed to fetch");
};

/** Every API route the app serves, as a URL with its dynamic segments filled in. */
function apiRoutes(): string[] {
  const root = join(WEB, "src/app/api");
  const found: string[] = [];
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) walk(path);
      else if (entry.name === "route.ts")
        found.push(`/api/${relative(root, dir)}`.replace(/\[\.\.\.\w+\]|\[\w+\]/g, "x1"));
    }
  };
  walk(root);
  return found;
}

describe("the service worker's caching rule", () => {
  it("finds the app's API routes, including the quote, signing and wallet ones", () => {
    const routes = apiRoutes();
    for (const route of [
      "/api/predict/quote",
      "/api/attest",
      "/api/purchases",
      "/api/rpc",
      "/api/dev-wallet",
      "/api/split/open",
    ]) {
      expect(routes).toContain(route);
    }
  });

  it("leaves every API route to the network, read or write, fetched or opened", async () => {
    const worker = loadWorker(online);
    await worker.lifecycle("install");
    await worker.lifecycle("activate");
    const writesAfterInstall = worker.writes.length;
    for (const route of apiRoutes()) {
      for (const init of [{}, { method: "POST" }, { mode: "navigate" }]) {
        expect(
          await worker.fetchEvent(new FakeRequest(route, init)),
          `${init.method ?? "GET"} ${route}`,
        ).toBeUndefined();
      }
    }
    expect(worker.writes.length).toBe(writesAfterInstall);
  });

  it("opens Kasor's offline page for any screen when the network is down", async () => {
    let network = online;
    const worker = loadWorker((request) => network(request));
    await worker.lifecycle("install");
    await worker.lifecycle("activate");
    network = offline;
    for (const screen of ["/", "/packs/onepiece", "/predictions", "/cards/x1", "/splits/x1"]) {
      const answer = await worker.fetchEvent(new FakeRequest(screen, { mode: "navigate" }));
      expect(answer?.body, screen).toBe("network:/offline.html");
    }
  });

  it("takes every screen from the network while online and keeps none of it, so a deploy shows on the next open", async () => {
    const worker = loadWorker(online);
    await worker.lifecycle("install");
    await worker.lifecycle("activate");
    expect(worker.writes).toEqual(OFFLINE_FILES.map((path) => `${ORIGIN}${path}`));
    for (const screen of ["/", "/packs/onepiece", "/predictions"]) {
      expect((await worker.fetchEvent(new FakeRequest(screen, { mode: "navigate" })))?.body).toBe(
        `network:${screen}`,
      );
    }
    expect(worker.writes).toEqual(OFFLINE_FILES.map((path) => `${ORIGIN}${path}`));
  });

  it("uses the response the browser started while the worker woke, without asking the network again", async () => {
    let asked = 0;
    const worker = loadWorker(async (request) => {
      asked++;
      return online(request);
    });
    await worker.lifecycle("install");
    const before = asked;
    const answer = await worker.fetchEvent(
      new FakeRequest("/predictions", { mode: "navigate" }),
      new FakeResponse("preloaded"),
    );
    expect(answer?.body).toBe("preloaded");
    expect(asked).toBe(before);
  });

  it("draws the offline page in Kasor's serif, from the cache, with no network", async () => {
    let network = online;
    const worker = loadWorker((request) => network(request));
    await worker.lifecycle("install");
    network = offline;
    const font = await worker.fetchEvent(new FakeRequest("/fonts/instrument-serif-latin.woff2"));
    expect(font?.body).toBe("network:/fonts/instrument-serif-latin.woff2");
  });

  it("drops an earlier version's offline page when a new worker takes over", async () => {
    const worker = loadWorker(online);
    worker.stores.set(
      "kasor-offline-0000000000",
      new Map([[`${ORIGIN}/offline.html`, new FakeResponse("old")]]),
    );
    await worker.lifecycle("install");
    await worker.lifecycle("activate");
    expect([...worker.stores.keys()]).toEqual([cacheName()]);
  });

  it("names its cache after the files it keeps, so a changed offline page installs a new worker", () => {
    const hash = createHash("sha256");
    for (const path of OFFLINE_FILES) hash.update(readFileSync(join(WEB, "public", path)));
    const expected = `kasor-offline-${hash.digest("hex").slice(0, 10)}`;
    expect(cacheName(), `the offline files changed: set OFFLINE_CACHE in public/sw.js to "${expected}"`).toBe(
      expected,
    );
  });

  it("leaves scripts, images, other hosts and every request but a GET to the network", async () => {
    const worker = loadWorker(offline);
    for (const request of [
      new FakeRequest("/_next/static/chunks/app.js"),
      new FakeRequest("/brand/kasor-seal-512.png"),
      new FakeRequest("/packs/onepiece?_rsc=1"),
      new FakeRequest("https://api.devnet.solana.com/"),
      new FakeRequest("https://explorer.solana.com/tx/x1", { mode: "navigate" }),
      new FakeRequest("/packs/onepiece", { mode: "navigate", method: "POST" }),
    ]) {
      expect(await worker.fetchEvent(request), `${request.method} ${request.url}`).toBeUndefined();
    }
  });
});
