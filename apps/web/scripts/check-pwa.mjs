// The installable app in a real browser (ticket 105). A proxy on a free port stands between Chromium and the dev server,
// so the check can take the network away and ship a "deploy" without touching the server:
//   1. Chrome's own installability check finds nothing missing, and the manifest parses without errors;
//   2. the worker controls the page and Cache Storage holds the offline page and its font only;
//   3. with the network gone, opening a screen shows Kasor's offline page and an API request fails (nothing cached);
//   4. a deploy (new HTML, a new worker) reaches the open app on its next open: no stale screen, the old cache gone.
//
// BASE_URL=http://localhost:<port> [SHOT_DIR=<folder>] node scripts/check-pwa.mjs   (from apps/web, with this checkout's dev server up)
import { mkdirSync } from "node:fs";
import { createServer } from "node:http";
import { connect } from "node:net";
import { join } from "node:path";
import { attachTab, startChromium } from "./cdp.mjs";

if (!process.env.BASE_URL) throw new Error("set BASE_URL to a dev server of this checkout (the worker must be the one under test)");
const upstream = new URL(process.env.BASE_URL);
let online = true;
let release = "A";

// Forwards to the dev server; offline, it drops the connection as a dead network would. Each release marks its HTML,
// and release B also changes the worker, as a deploy that changes the offline page does.
const proxy = createServer(async (req, res) => {
  if (!online) return req.socket.destroy();
  const body = req.method === "GET" || req.method === "HEAD" ? undefined : req;
  const headers = { ...req.headers };
  for (const hop of ["accept-encoding", "connection", "keep-alive", "upgrade"]) delete headers[hop];
  let answer;
  try {
    answer = await fetch(new URL(req.url, upstream), { method: req.method, headers, body, duplex: "half", redirect: "manual" });
  } catch {
    return req.socket.destroy();
  }
  const type = answer.headers.get("content-type") ?? "";
  const out = Object.fromEntries([...answer.headers].filter(([k]) => !["content-length", "content-encoding", "transfer-encoding"].includes(k)));
  let data = Buffer.from(await answer.arrayBuffer());
  if (type.includes("text/html") && !req.url.startsWith("/offline.html")) {
    data = Buffer.from(data.toString().replace("</head>", `<meta name="kasor-release" content="${release}"></head>`));
  }
  if (req.url.startsWith("/sw.js") && release === "B") {
    data = Buffer.from(data.toString().replace(/const OFFLINE_CACHE = "[^"]+";/, 'const OFFLINE_CACHE = "kasor-offline-release-b";'));
  }
  res.writeHead(answer.status, out);
  res.end(data);
});
// The dev server's hot reload socket, passed through as raw bytes: the dev client hydrates only once it connects.
proxy.on("upgrade", (req, socket, head) => {
  if (!online) return socket.destroy();
  const out = connect(Number(upstream.port), upstream.hostname, () => {
    const lines = [`${req.method} ${req.url} HTTP/1.1`];
    for (let i = 0; i < req.rawHeaders.length; i += 2) lines.push(`${req.rawHeaders[i]}: ${req.rawHeaders[i + 1]}`);
    out.write(`${lines.join("\r\n")}\r\n\r\n`);
    out.write(head);
    out.pipe(socket).pipe(out);
  });
  out.on("error", () => socket.destroy());
  socket.on("error", () => out.destroy());
});
await new Promise((resolve) => proxy.listen(0, "127.0.0.1", resolve));
const base = `http://localhost:${proxy.address().port}`;

let failures = 0;
const check = (ok, what) => {
  console.log(`${ok ? "PASS" : "FAIL"}  ${what}`);
  if (!ok) failures++;
};

const chromium = await startChromium({ name: "check-pwa" });
try {
  const tab = await attachTab(chromium.cdpUrl, "about:blank");
  await tab.send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
  const open = async (path) => {
    await tab.send("Page.navigate", { url: new URL(path, base).href });
    await tab.waitFor(`document.readyState === "complete"`);
  };
  const cacheContents = () =>
    tab.js(`(async () => Promise.all((await caches.keys()).map(async (name) =>
      [name, (await (await caches.open(name)).keys()).map((r) => new URL(r.url).pathname)])))()`);

  // 1-2: online, the worker takes over
  await open("/");
  const controlled = await tab.waitFor(`navigator.serviceWorker.controller !== null`, 60_000);
  check(controlled, "the service worker controls the page");
  const { errors: manifestErrors, data: manifestText } = await tab.send("Page.getAppManifest");
  check(manifestErrors.length === 0, `the manifest parses without errors ${JSON.stringify(manifestErrors)}`);
  const parsed = JSON.parse(manifestText ?? "{}");
  check(Boolean(parsed.description) && parsed.screenshots?.length >= 3, "the manifest carries a description and screenshots");
  const { installabilityErrors } = await tab.send("Page.getInstallabilityErrors");
  check(installabilityErrors.length === 0, `Chrome's installability check: ${JSON.stringify(installabilityErrors)}`);
  await open("/packs/pokemon_25");
  await open("/predictions");
  check(
    JSON.stringify(await cacheContents()) === JSON.stringify([[await swCacheName(), ["/offline.html", "/fonts/instrument-serif-latin.woff2"]]]),
    `Cache Storage holds the offline page and its font only, after three screens and their API calls: ${JSON.stringify(await cacheContents())}`,
  );

  // 3: offline
  online = false;
  await open("/packs/pokemon_25");
  const offlineText = await tab.js(`document.body.innerText`);
  if (process.env.SHOT_DIR) {
    mkdirSync(process.env.SHOT_DIR, { recursive: true });
    console.log(`saved ${await tab.shot(join(process.env.SHOT_DIR, "offline-390x844.png"))}`);
  }
  check(offlineText.includes("You’re offline") && offlineText.includes("Try again"), "offline, a screen opens on Kasor's offline page");
  const api = await tab.js(`fetch("/api/packs").then((r) => "answered " + r.status, (e) => "failed: " + e.message)`);
  check(api.startsWith("failed"), `offline, an API request fails rather than answering from a cache (${api})`);
  // The browser learns the network is back as a phone does: offline, then online again.
  const emulate = (offline) =>
    tab.send("Network.emulateNetworkConditions", { offline, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
  await tab.send("Network.enable");
  await emulate(true);
  online = true;
  await emulate(false);
  const back = await tab.waitFor(`document.querySelector('meta[name="kasor-release"]')?.content === "A"`, 30_000);
  check(back, "back online, the offline page reloads into the screen");

  // 4: a deploy
  release = "B";
  await open("/");
  check(
    (await tab.js(`document.querySelector('meta[name="kasor-release"]')?.content`)) === "B",
    "after a deploy, the next open shows the new release's screen",
  );
  const newWorker = await tab.waitFor(`caches.keys().then((k) => k.length === 1 && k[0] === "kasor-offline-release-b")`, 60_000);
  check(newWorker, `after a deploy that changes the worker, the new worker takes over and the old cache is gone (${JSON.stringify(await cacheContents())})`);
} finally {
  chromium.stop();
  proxy.close();
}

async function swCacheName() {
  const source = await (await fetch(new URL("/sw.js", upstream))).text();
  return /const OFFLINE_CACHE = "([^"]+)";/.exec(source)?.[1];
}

console.log(failures ? `${failures} check(s) failed` : "all checks passed");
process.exit(failures ? 1 : 0);
