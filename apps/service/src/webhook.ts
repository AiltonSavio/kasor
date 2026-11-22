import type { Alert } from "./bot";

/** One POST of the alert as JSON; `text` is there for webhooks that expect it (Slack, Discord-compatible bridges, ntfy). */
export async function postAlert(url: string, alert: Alert, fetchFn: typeof fetch = fetch): Promise<void> {
  const response = await fetchFn(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(alert),
    signal: AbortSignal.timeout(10_000),
  });
  if (!response.ok) throw new Error(`the alert webhook answered ${response.status}`);
}
