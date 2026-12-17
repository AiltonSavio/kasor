import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it, vi } from "vitest";
import { GET } from "@/app/api/pulls/route";
import { register } from "@/instrumentation";
import { closeCheckout } from "@/server/checkout/runtime";
import { purchases, stopPurchases } from "@/server/purchases/runtime";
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
it.each([
  "locked",
  "corrupt",
  "unwritable",
  "missing secret",
  "missing date",
  "bad date",
  "changed date",
  "held",
  "enabled",
])("origin readiness with social %s", async (reason) => {
  vi.useFakeTimers();
  const dir = mkdtempSync(join(tmpdir(), "social-start-"));
  const file = join(dir, "social.sqlite");
  const date = "2026-12-17T00:00:00Z";
  const held =
    reason === "locked" || reason === "changed date"
      ? openSocial({ file, network: "devnet", secret: "fixture", noticeFrom: date, now: 1 })
      : undefined;
  if (reason === "changed date") held?.close();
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
    SOCIAL_DB_FILE: reason === "unwritable" ? join(dir, "missing", "file") : file,
    SOCIAL_ID_SECRET: reason === "missing secret" ? undefined : "fixture",
    SOCIAL_NOTICE_FROM:
      reason === "missing date"
        ? undefined
        : reason === "bad date"
          ? "yesterday"
          : reason === "changed date"
            ? "2026-12-18T00:00:00Z"
            : date,
  }))
    vi.stubEnv(k, v);
  vi.stubGlobal("fetch", async () =>
    Response.json({ result: "EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG" }),
  );
  const errors = vi.spyOn(console, "error").mockImplementation(() => {});
  try {
    await register();
    startSocial();
    expect(purchases("reserve")).toHaveProperty("service");
    expect(Reflect.get(globalThis, Symbol.for("kasor.shutdown"))).toBeTypeOf("function");
    expect(!!socialStore()).toBe(reason === "enabled");
    if (reason === "held") expect(existsSync(file)).toBe(false);
    if (reason !== "enabled")
      expect(await GET(new Request("https://example.org/api/pulls?mint=abc")).json()).toEqual([]);
    expect(errors.mock.calls.filter(([s]) => s.includes("social-alert"))).toHaveLength(
      ["held", "enabled"].includes(reason) ? 0 : 1,
    );
    if (reason === "changed date") expect(errors.mock.calls.flat().join()).toContain("SOCIAL_NOTICE_FROM");
  } finally {
    if (reason === "locked") held?.close();
    stopSocial();
    rmSync(dir, { recursive: true, force: true });
  }
});
