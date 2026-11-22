import { describe, expect, it } from "vitest";
import type { Alert } from "../src/bot";
import { postAlert } from "../src/webhook";

const alert = {
  event: "unsettled-at-window-end",
  text: "Card Margin: a Loan was not settled",
  card: "C",
} as unknown as Alert;

describe("the alert webhook", () => {
  it("posts the alert once as JSON", async () => {
    const calls: { url: string; init?: RequestInit }[] = [];
    const fetchFn = (async (url: string, init?: RequestInit) => {
      calls.push({ url, init });
      return new Response("ok", { status: 200 });
    }) as unknown as typeof fetch;
    await postAlert("https://hooks.example/abc", alert, fetchFn);
    expect(calls).toHaveLength(1);
    expect(calls[0]?.init?.method).toBe("POST");
    expect(JSON.parse(String(calls[0]?.init?.body))).toMatchObject({ text: alert.text, event: alert.event });
  });

  it("throws when the webhook answers an error, so the Bot can log it", async () => {
    const fetchFn = (async () => new Response("no", { status: 500 })) as unknown as typeof fetch;
    await expect(postAlert("https://hooks.example/abc", alert, fetchFn)).rejects.toThrow(/500/);
  });
});
