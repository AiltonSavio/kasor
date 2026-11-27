import type { AttestorAlert } from "./attestor";
import type { Logger } from "./log";
import { postAlert } from "./webhook";

/**
 * What the Attestor does with an alert: one line in the log and one POST to the webhook, and at most one of each kind in
 * `minGapSecs`, so a rule set that stays at an unreviewed revision raises one alert, not one per Draw attempted against it.
 * It never throws: a webhook that is down is a log line, and the refusal that came with the alert is unchanged.
 */
export function createAttestorAlerts(options: {
  logger: Logger;
  webhookUrl?: string;
  minGapSecs?: number;
  /** Unix seconds. */
  now?: () => number;
  fetch?: typeof fetch;
}): (alert: AttestorAlert) => Promise<void> {
  const gap = options.minGapSecs ?? 3_600;
  const now = options.now ?? (() => Date.now() / 1_000);
  const lastSent = new Map<string, number>();
  return async (alert) => {
    const at = now();
    const last = lastSent.get(alert.event);
    if (last !== undefined && at - last < gap) return;
    lastSent.set(alert.event, at);
    options.logger.error("attestor-alert", { event: alert.event, text: alert.text });
    if (!options.webhookUrl) {
      options.logger.warn("alert-not-sent", { reason: "ALERT_WEBHOOK_URL is not set", event: alert.event });
      return;
    }
    try {
      await postAlert(options.webhookUrl, alert, options.fetch);
    } catch (error) {
      options.logger.warn("alert-not-sent", {
        reason: error instanceof Error ? error.message : String(error),
        event: alert.event,
      });
    }
  };
}
