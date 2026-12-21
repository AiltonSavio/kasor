import { NETWORK } from "../config";

const TEST = "kasor:test-traffic";
const visited = (mint: string) => `kasor:games-visit:${NETWORK}:${mint}`;
const opened = (id: string, wallet = "") => `kasor:invite-opened:${id}:${wallet}`;

/** An automated browser, or one opened once with `?traffic=test`: it is counted apart from Players. */
export function testTraffic(): boolean {
  if (navigator.webdriver) return true;
  try {
    if (new URLSearchParams(location.search).get("traffic") === "test") localStorage.setItem(TEST, "1");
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
