import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it, vi } from "vitest";
import { register } from "@/instrumentation";
import * as config from "@/lib/config";
import { mainnetTerms } from "@/lib/termsText";
import { closeCheckout } from "@/server/checkout/runtime";
import { purchases, stopPurchases } from "@/server/purchases/runtime";
import { readPulls } from "@/server/social/read";
import { socialStore, startSocial, stopSocial } from "@/server/social/runtime";
import { openSocial } from "@/server/social/store";

vi.mock("@/server/referrals/runtime", () => ({
  startReferrals: vi.fn(),
  referralStore: () => ({ close: vi.fn() }),
}));
vi.mock("@/server/packSplit/runtime", () => ({ startSplitRunner: vi.fn() }));
vi.mock("@/server/saleAllowanceRuntime", () => ({ watchSaleAllowance: vi.fn() }));
afterEach(() => {
  stopSocial();
  closeCheckout();
  stopPurchases();
  for (const key of ["kasor.checkout", "kasor.shutdown"]) Reflect.deleteProperty(globalThis, Symbol.for(key));
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});
it.each(["locked", "corrupt", "unwritable", "missing secret", "mainnet", "held", "enabled"])(
  "origin readiness with social %s",
  async (reason) => {
    vi.useFakeTimers();
    const dir = mkdtempSync(join(tmpdir(), "social-start-"));
    const file = join(dir, "social.sqlite");

    const held =
      reason === "locked" ? openSocial({ file, network: "devnet", secret: "fixture", now: 1 }) : undefined;

    if (reason === "corrupt") writeFileSync(file, "invalid SQLite");
    for (const [k, v] of Object.entries({
      NEXT_RUNTIME: "nodejs",
      KASOR_MODE: reason === "held" ? "held" : "enabled",
      PURCHASE_DB_FILE: join(dir, "p"),
      CHECKOUT_DB_FILE: join(dir, "c"),
      PURCHASE_RPC_URL: "https://a.example",
      PURCHASE_RPC_URL_2: "https://b.example",
      PURCHASE_BACKUP_DIR: undefined,
      ALERT_WEBHOOK_URL: undefined,
      TOKEN_PACK_ORIGIN: undefined,
      SOCIAL_DB_FILE:
        reason === "mainnet" ? undefined : reason === "unwritable" ? join(dir, "missing", "file") : file,
      SOCIAL_ID_SECRET: reason === "missing secret" ? undefined : "fixture",
    }))
      vi.stubEnv(k, v);
    vi.stubGlobal("fetch", async () =>
      Response.json({ result: "EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG" }),
    );
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      await register();
      if (reason === "mainnet") {
        expect(
          JSON.stringify(
            mainnetTerms({ product: "Kasor", operator: "Ana", email: "ana@example.org", venue: "Venue" }),
          ),
        ).toContain("wallet is shown in short form");
        vi.spyOn(config, "NETWORK", "get").mockReturnValue("mainnet");
        vi.stubEnv("SOCIAL_DB_FILE", file);
        startSocial();
        expect(existsSync(file)).toBe(false);
      }
      startSocial();
      expect(purchases("reserve")).toHaveProperty("service");
      expect(Reflect.get(globalThis, Symbol.for("kasor.shutdown"))).toBeTypeOf("function");
      expect(!!socialStore()).toBe(reason === "enabled");
      if (reason === "held") expect(existsSync(file)).toBe(false);
      if (reason !== "enabled") expect(readPulls(socialStore(), "abc")).toEqual([]);
      expect(errors.mock.calls.filter(([s]) => s.includes("social-alert"))).toHaveLength(
        ["held", "enabled"].includes(reason) ? 0 : 1,
      );
      if (reason === "mainnet") expect(errors.mock.calls.flat().join()).toContain("mainnet");
    } finally {
      if (reason === "locked") held?.close();
      stopSocial();
      rmSync(dir, { recursive: true, force: true });
    }
  },
);

it("aborts the in-flight vault fetch before draining and closing social", async () => {
  vi.useFakeTimers();
  const dir = mkdtempSync(join(tmpdir(), "social-abort-"));
  for (const [k, v] of Object.entries({
    NEXT_RUNTIME: "nodejs",
    KASOR_MODE: "enabled",
    PURCHASE_DB_FILE: join(dir, "p"),
    CHECKOUT_DB_FILE: join(dir, "c"),
    SOCIAL_DB_FILE: join(dir, "s"),
    SOCIAL_ID_SECRET: "fixture",
    PURCHASE_RPC_URL: "https://a.example",
    PURCHASE_RPC_URL_2: "https://b.example",
    PURCHASE_BACKUP_DIR: undefined,
    TOKEN_PACK_ORIGIN: undefined,
    ALERT_WEBHOOK_URL: undefined,
  }))
    vi.stubEnv(k, v);
  let signal: AbortSignal | undefined;
  const waiting = Promise.withResolvers<Response>();
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    if (String(url).includes("publicNft")) {
      signal = init.signal ?? undefined;
      signal?.addEventListener("abort", () => waiting.reject(Error("aborted")));
      return waiting.promise;
    }
    return Response.json({ result: "EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG" });
  });
  try {
    await register();
    const store = socialStore();
    if (!store) throw Error("social off");
    vi.spyOn(store, "unread").mockReturnValue([
      { purchase: "p", address: "card", insured: 70, cutoff: Date.now() + 1800000, backfilled: 1, retry: 0 },
    ]);
    const writes = vi.spyOn(store, "facts");
    await vi.advanceTimersByTimeAsync(2000);
    expect(signal?.aborted).toBe(false);
    const closing = Reflect.get(globalThis, Symbol.for("kasor.shutdown"))(Promise.resolve());
    expect(signal?.aborted).toBe(true);
    await closing;
    expect(writes).not.toHaveBeenCalled();
  } finally {
    waiting.resolve(Response.json({}));
    rmSync(dir, { recursive: true, force: true });
  }
});
