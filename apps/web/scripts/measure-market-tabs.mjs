// Count the market-list requests from ten Predictions tabs over a minute.
// Correlate the interval with the Worker's "market-chain-read" events to count upstream scans.
import { openTab, sleep, startChromium, STORIES_SEEN } from "./cdp.mjs";
const origin = new URL(process.env.BASE_URL).origin;
const browser = await startChromium({
  name: "market-tabs",
  args: ["--disable-background-timer-throttling", "--disable-renderer-backgrounding"],
});
try {
  let requests = 0;
  const tabs = await Promise.all(
    Array.from({ length: 10 }, async () => {
      const tab = await openTab(browser.cdpUrl, "about:blank");
      await tab.send("Network.enable");
      await tab.send("Page.addScriptToEvaluateOnNewDocument", { source: STORIES_SEEN });
      tab.on(({ method, params }) => {
        if (method === "Network.requestWillBeSent" && params.request.url === origin + "/api/pm/markets")
          requests++;
      });
      return tab;
    }),
  );
  const from = new Date().toISOString();
  await Promise.all(tabs.map((tab) => tab.send("Page.navigate", { url: origin + "/predictions" })));
  await sleep(60000);
  console.log(JSON.stringify({ from, to: new Date().toISOString(), tabs: tabs.length, requests }));
} finally {
  browser.stop();
}
