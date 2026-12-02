// Kasor's service worker (ticket 105). It keeps the offline page and the font its heading uses, and answers two kinds
// of request: opening a screen, and those two files. Screens always come from the network, so a deploy reaches an
// installed app on its next open; the offline page shows only when the network fails. Everything else (API, quotes, signing, wallets, RPC, other hosts, anything not a
// GET) never reaches this worker's code and goes to the network as if there were no worker.
// `test/service-worker.test.ts` holds these rules, and fails with the new name when OFFLINE_CACHE must change.

const OFFLINE_CACHE = "kasor-offline-38e779638c";
const OFFLINE_PAGE = "/offline.html";
const OFFLINE_FILES = [OFFLINE_PAGE, "/fonts/instrument-serif-latin.woff2"];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(OFFLINE_CACHE)
      .then((cache) => cache.addAll(OFFLINE_FILES.map((path) => new Request(path, { cache: "reload" }))))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      for (const name of await caches.keys()) if (name !== OFFLINE_CACHE) await caches.delete(name);
      // Starts a screen's request while the worker wakes: opening a screen waits on the network, not the worker.
      await self.registration.navigationPreload?.enable();
      await self.clients.claim();
    })(),
  );
});

/** A screen of this site being opened: the only request this worker answers. */
function isScreen(request) {
  if (request.mode !== "navigate" || request.method !== "GET") return false;
  const url = new URL(request.url);
  return url.origin === self.location.origin && url.pathname !== "/api" && !url.pathname.startsWith("/api/");
}

/** The offline page's font, asked for by the offline page itself. */
function isOfflineFont(request) {
  const url = new URL(request.url);
  return (
    request.method === "GET" &&
    request.mode !== "navigate" &&
    url.origin === self.location.origin &&
    url.pathname !== OFFLINE_PAGE &&
    OFFLINE_FILES.includes(url.pathname)
  );
}

self.addEventListener("fetch", (event) => {
  if (isOfflineFont(event.request)) {
    event.respondWith(caches.match(event.request.url).then((kept) => kept ?? fetch(event.request)));
    return;
  }
  if (!isScreen(event.request)) return;
  event.respondWith(
    (async () => {
      try {
        return (await event.preloadResponse) ?? (await fetch(event.request));
      } catch {
        return (await caches.match(OFFLINE_PAGE)) ?? Response.error();
      }
    })(),
  );
});
