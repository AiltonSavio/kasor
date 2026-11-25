import { describe, expect, it } from "vitest";
import { createAttestorAlerts } from "../src/alerts";
import type { AttestorAlert } from "../src/attestor";
import { recordingLogger } from "../src/log";

const alert: AttestorAlert = { event: "rule-set-revision-unreviewed", text: "the rule set changed" };

function setup(options: { status?: number; webhookUrl?: string | null } = {}) {
  const logger = recordingLogger();
  const posts: string[] = [];
  let now = 1_000;
  const send = createAttestorAlerts({
    logger,
    ...(options.webhookUrl === null ? {} : { webhookUrl: options.webhookUrl ?? "https://hooks.example/a" }),
    now: () => now,
    fetch: (async (_url: string, init?: RequestInit) => {
      posts.push(String(init?.body));
      return new Response("", { status: options.status ?? 200 });
    }) as unknown as typeof fetch,
  });
  return { send, logger, posts, advance: (secs: number) => (now += secs) };
}

describe("the Attestor's alerts", () => {
  it("logs and posts an alert once, however many Draws meet the same cause within the hour", async () => {
    const t = setup();
    await t.send(alert);
    await t.send(alert);
    t.advance(3_599);
    await t.send(alert);
    expect(t.posts).toHaveLength(1);
    expect(JSON.parse(t.posts[0] ?? "{}")).toMatchObject({ text: alert.text });
    expect(t.logger.records.filter((r) => r.event === "attestor-alert")).toHaveLength(1);
  });

  it("raises it again after the hour", async () => {
    const t = setup();
    await t.send(alert);
    t.advance(3_600);
    await t.send(alert);
    expect(t.posts).toHaveLength(2);
  });

  it("logs a webhook that fails or is not set, and never throws", async () => {
    const down = setup({ status: 500 });
    await down.send(alert);
    expect(down.logger.records.find((r) => r.event === "alert-not-sent")?.fields.reason).toMatch(/500/);
    const none = setup({ webhookUrl: null });
    await none.send(alert);
    expect(none.posts).toEqual([]);
    expect(none.logger.records.find((r) => r.event === "alert-not-sent")?.fields.reason).toMatch(
      /ALERT_WEBHOOK_URL/,
    );
  });
});
