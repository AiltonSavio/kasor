// Kasor's service worker (ticket 105). It keeps one thing, the offline page, and answers one kind of request: opening a
// screen. Screens always come from the network, so a deploy reaches an installed app on its next open; the offline page
// shows only when the network fails. Everything else (API, quotes, signing, wallets, RPC, other hosts, anything not a
// GET) never reaches this worker's code and goes to the network as if there were no worker.
// `test/service-worker.test.ts` holds these rules, and fails with the new name when OFFLINE_CACHE must change.

const OFFLINE_CACHE = "kasor-offline-245e65005c";
const OFFLINE_PAGE = "/offline.html";

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(OFFLINE_CACHE)
      .then((cache) => cache.addAll([new Request(OFFLINE_PAGE, { cache: "reload" })]))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      for (const name of await caches.keys()) if (name !== OFFLINE_CACHE) await caches.delete(name);
      // Starts the screen's request while the worker wakes, so opening a screen waits on the network, not on the worker.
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

self.addEventListener("fetch", (event) => {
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
