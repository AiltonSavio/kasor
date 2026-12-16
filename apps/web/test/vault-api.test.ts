import { describe, expect, it, vi } from "vitest";
import { collectorCrypt } from "@/server/purchases/clients";
import { PartnerKeyMissing, vaultApi } from "@/server/vaultApi";

function recording() {
  const sent: { url: string; headers: Headers }[] = [];
  const fetchFn = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
    sent.push({ url: String(url), headers: new Headers(init?.headers) });
    return Response.json({ memo: "cc-1" });
  }) as unknown as typeof fetch;
  return { sent, fetchFn };
}

const creates = (call: ReturnType<typeof vaultApi>) =>
  call("/api/generatePack", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ playerAddress: "Ana", packType: "yu07w_vortex_25", turbo: false }),
  });

describe("a request to the vault", () => {
  it("refuses a Pack's creation on mainnet before it leaves when no partner key is configured", async () => {
    const { sent, fetchFn } = recording();
    const warn = vi.fn();
    const call = vaultApi({ network: "mainnet", fetchFn, partnerKey: async () => undefined, warn });
    await expect(creates(call)).rejects.toBeInstanceOf(PartnerKeyMissing);
    await expect(creates(call)).rejects.toBeInstanceOf(PartnerKeyMissing);
    expect(sent).toEqual([]);
    expect(warn).toHaveBeenCalledTimes(1);
  });

  it("carries the partner key on a Pack's creation, its other headers kept", async () => {
    const { sent, fetchFn } = recording();
    const call = vaultApi({ network: "mainnet", fetchFn, partnerKey: async () => "k-123" });
    await creates(call);
    expect(sent).toHaveLength(1);
    expect(sent[0].url).toMatch(/\/api\/generatePack$/);
    expect(sent[0].headers.get("x-api-key")).toBe("k-123");
    expect(sent[0].headers.get("content-type")).toBe("application/json");
  });

  it("carries the key on every other request too, and refuses none of them on mainnet without it", async () => {
    const withKey = recording();
    const keyed = vaultApi({ network: "mainnet", fetchFn: withKey.fetchFn, partnerKey: async () => "k-123" });
    await keyed("/api/openPack", { method: "POST", body: "{}" });
    await keyed("/api/submitTransaction", { method: "POST", body: "{}" });
    await keyed("/api/machines");
    expect(withKey.sent.map((s) => s.headers.get("x-api-key"))).toEqual(["k-123", "k-123", "k-123"]);

    const without = recording();
    const bare = vaultApi({
      network: "mainnet",
      fetchFn: without.fetchFn,
      partnerKey: async () => undefined,
    });
    await bare("/api/openPack", { method: "POST", body: "{}" });
    await bare("/api/machines");
    expect(without.sent.map((s) => s.headers.has("x-api-key"))).toEqual([false, false]);
  });

  it("creates a Pack on devnet without a key, and with one when it is configured", async () => {
    const bare = recording();
    await creates(vaultApi({ network: "devnet", fetchFn: bare.fetchFn, partnerKey: async () => undefined }));
    expect(bare.sent[0].headers.has("x-api-key")).toBe(false);

    const keyed = recording();
    await creates(vaultApi({ network: "devnet", fetchFn: keyed.fetchFn, partnerKey: async () => "dev-k" }));
    expect(keyed.sent[0].headers.get("x-api-key")).toBe("dev-k");
  });

  it("treats a key that cannot be read as no key, saying so once", async () => {
    const { sent, fetchFn } = recording();
    const warn = vi.fn();
    const call = vaultApi({
      network: "mainnet",
      fetchFn,
      partnerKey: async () => {
        throw new Error("ENOENT");
      },
      warn,
    });
    await expect(creates(call)).rejects.toBeInstanceOf(PartnerKeyMissing);
    await call("/api/machines");
    expect(sent).toHaveLength(1);
    expect(sent[0].headers.has("x-api-key")).toBe(false);
    expect(warn.mock.calls.map(([line]) => JSON.parse(line).msg)).toEqual([
      "partner-key-unreadable",
      "partner-key-missing",
    ]);
  });

  it("is what the purchase client sends through, so a paid Pack's creation carries the key", async () => {
    const { sent, fetchFn } = recording();
    const cc = collectorCrypt(vaultApi({ network: "mainnet", fetchFn, partnerKey: async () => "k-123" }));
    await cc.generatePack("Ana", "yu07w_vortex_25");
    await cc.openPack("cc-1");
    expect(sent.map((s) => [new URL(s.url).pathname, s.headers.get("x-api-key")])).toEqual([
      ["/api/generatePack", "k-123"],
      ["/api/openPack", "k-123"],
    ]);
  });
});
