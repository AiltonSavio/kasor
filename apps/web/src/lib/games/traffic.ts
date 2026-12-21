import { NETWORK } from "../config";

const TEST = "kasor:test-traffic";
const visited = (mint: string) => `kasor:games-visit:${NETWORK}:${mint}`;
const opened = (id: string, wallet = "") => `kasor:invite-opened:${id}:${wallet}`;

/** `?traffic=test` marks this browser for good, since the address changes as rooms are made. */
export function markTestTraffic() {
  try {
    if (new URLSearchParams(location.search).get("traffic") === "test") localStorage.setItem(TEST, "1");
  } catch {}
}
/** An automated browser, or a marked one: it is counted apart from Players. */
export function isTestTraffic(): boolean {
  if (navigator.webdriver) return true;
  try {
    return localStorage.getItem(TEST) === "1";
  } catch {
    return false;
  }
}

/** True the first time only. A browser that keeps nothing is not counted, since each reload would count again. */
function first(store: () => Storage, key: string): boolean {
  try {
    if (store().getItem(key)) return false;
    store().setItem(key, "1");
    return true;
  } catch {
    return false;
  }
}
/** Once per token in a browser session. */
export const firstVisit = (mint: string) => first(() => sessionStorage, visited(mint));
/** Once per browser with no wallet, and once for each wallet it connects. */
export const firstOpening = (id: string, wallet?: string) => first(() => localStorage, opened(id, wallet));
