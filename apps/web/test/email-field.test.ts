import { describe, expect, it } from "vitest";
import { requestAttestedDraw } from "../src/lib/draw";
import { readEmail } from "../src/lib/emailField";

describe("the optional email", () => {
  it("is nothing when empty, an address when shaped like one, and bad otherwise", () => {
    expect(readEmail("")).toEqual({ kind: "none" });
    expect(readEmail("   ")).toEqual({ kind: "none" });
    expect(readEmail(" ana@example.com ")).toEqual({ kind: "ok", email: "ana@example.com" });
    for (const bad of ["ana", "ana@", "@example.com", "ana@example", "a na@example.com", "a@b@c.de"]) {
      expect(readEmail(bad)).toEqual({ kind: "bad" });
    }
  });

  it("goes with the request and is never written to the browser's storage", async () => {
    const sent: string[] = [];
    const storage = new Map<string, string>();
    const setItem = (k: string, v: string) => void storage.set(k, v);
    const original = globalThis.fetch;
    globalThis.fetch = (async (_url: string, init: RequestInit) => {
      sent.push(String(init.body));
      return Response.json({ ok: false, kind: "refused", reason: "x", message: "m" });
    }) as never;
    (globalThis as { localStorage?: unknown }).localStorage = { setItem };
    (globalThis as { sessionStorage?: unknown }).sessionStorage = { setItem };
    try {
      const base = {
        card: "So11111111111111111111111111111111111111112" as never,
        player: "11111111111111111111111111111111" as never,
        principal: 30_000_000n,
        quote: {} as never,
        shown: { termsVersion: 3, maxFee: 300_000n, minDeadline: 1_800_000_000n },
      };
      await requestAttestedDraw({ ...base, email: "ana@example.com" });
      await requestAttestedDraw(base);
    } finally {
      globalThis.fetch = original;
    }
    const withEmail = JSON.parse(sent[0] ?? "{}");
    const without = JSON.parse(sent[1] ?? "{}");
    expect(withEmail).toMatchObject({
      termsVersion: 3,
      maxFee: "300000",
      minDeadline: "1800000000",
      email: "ana@example.com",
    });
    expect("email" in without).toBe(false);
    expect(storage.size).toBe(0);
  });
});
