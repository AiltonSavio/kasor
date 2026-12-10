// BASE_URL=<hosted devnet origin> [SHOT_DIR=<folder>] node scripts/check-judge-sandbox.mjs
// Uses one starter drip and one $25 One Piece pack. Times the first live Loan, then repays it.
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { attachTab, BORROW_BUTTON, sleep, startChromium } from "./cdp.mjs";

const origin = new URL(process.env.BASE_URL).origin;
const page = new URL("/?c=onepiece", origin);
const response = await fetch(page, { method: "HEAD", redirect: "error" });
assert(response.ok && response.headers.get("x-kasor-network") === "devnet", "Expected the hosted devnet sandbox");
const shots = process.env.SHOT_DIR;
if (shots) mkdirSync(shots, { recursive: true });

const chromium = await startChromium({ name: "judge-sandbox" });
try {
  const tab = await attachTab(chromium.cdpUrl, "about:blank");
  await tab.send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
  await tab.send("Emulation.setTouchEmulationEnabled", { enabled: true });

  const wait = async (element, label) => {
    if (await tab.waitFor(`Boolean(${element})`, 60_000)) return;
    if (shots) await tab.shot(join(shots, "timeout.png"));
    const { url, text } = await tab.read();
    throw new Error(`Waiting for ${label} at ${url}: ${text}`);
  };
  const reachable = (label) => `(() => {
      const control = ${tab.button(label)};
      if (!control) return null;
      control.scrollIntoView({ block: "nearest", behavior: "instant" });
      const box = control.getBoundingClientRect();
      const x = box.left + box.width / 2;
      const y = box.top + box.height / 2;
      return control.contains(document.elementFromPoint(x, y)) ? control : null;
    })()`;
  const press = async (label) => {
    const control = reachable(label);
    await wait(control, label);
    // Recheck the current element and activate it in one browser task as the overlay moves.
    const clicked = await tab.js(`(() => {
      const button = ${control};
      if (!button) return false;
      button.click();
      return true;
    })()`);
    assert(clicked, `The ${label} control disappeared before activation`);
  };
  // Capture the explorer links shown on this Card for independent ledger verification.
  const receipt = async (what) => {
    const link = `document.querySelector('a[title="View the ${what} on the explorer"]')`;
    await wait(link, what);
    const url = new URL(await tab.js(`${link}.href`));
    assert.equal(url.origin, "https://explorer.solana.com");
    assert.equal(url.searchParams.get("cluster"), "devnet");
    assert.match(url.pathname, /^\/tx\/[1-9A-HJ-NP-Za-km-z]{64,88}$/);
    return url.href;
  };

  await tab.send("Network.enable");
  let drip;
  tab.on(({ method, params }) => {
    if (method === "Network.responseReceived" && params.response.url === new URL("/api/drip", origin).href)
      drip = params.response.status;
  });

  const start = performance.now();
  await tab.send("Page.navigate", { url: page.href });
  await wait("document.readyState === 'complete' && location.pathname === '/'", "the pack screen");
  await press("Connect wallet");
  await press("Try with a demo wallet");
  const fundingDeadline = performance.now() + 60_000;
  while (drip === undefined && performance.now() < fundingDeadline) await sleep(100);
  assert.equal(drip, 200, "The sandbox must fund the fresh demo wallet");
  await wait("document.querySelector('.account-menu')", "the connected wallet");
  await press("Rip · $25");
  await press("Skip"); // First-purchase guide.
  await wait("location.pathname.startsWith('/cards/')", "the purchased Card");
  if (await tab.js("!!document.querySelector('.rip3d')")) await press("Skip");
  await wait("!document.querySelector('.rip3d')", "the revealed Card");
  const cardPath = await tab.js("location.pathname");
  const purchase = await receipt("purchase");
  console.log(JSON.stringify({ card: cardPath, purchase }));
  await press(BORROW_BUTTON);
  await press("Open long");
  await press("See your Card");
  await wait(reachable("Repay ("), "Repay on the live Card");
  const seconds = (performance.now() - start) / 1000;
  assert.equal(await tab.js("location.pathname"), cardPath);
  const draw = await receipt("borrow");
  console.log(JSON.stringify({ card: cardPath, seconds, purchase, draw }));
  if (shots) await tab.shot(join(shots, "live.png"));

  await press("Repay (");
  // The completed repayment opens its receipt automatically.
  const repayment = await receipt("repayment");
  await wait("[...document.querySelectorAll('h1,h2')].some(el => el.innerText === 'Card returned')", "the returned Card");
  assert.equal(await tab.js("location.pathname"), cardPath);
  assert.equal(new Set([purchase, draw, repayment]).size, 3, "Expected three distinct receipts");
  console.log(JSON.stringify({ repayment }));
  if (shots) await tab.shot(join(shots, "repaid.png"));
  // Finish the repayment even when the timing check fails.
  assert(seconds <= 60, `The first live Loan took ${seconds.toFixed(2)} seconds (target 60)`);
} finally {
  chromium.stop();
}
