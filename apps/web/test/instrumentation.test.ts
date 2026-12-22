import { afterEach, expect, it, vi } from "vitest";
import { register } from "@/instrumentation";
import { startSplitRunner } from "@/server/packSplit/runtime";

vi.mock("@/server/purchases/runtime", () => ({
  startPurchases: vi.fn(),
  stopPurchases: vi.fn(),
  purchases: vi.fn(() => ({ service: {} })),
}));
vi.mock("@/server/referrals/runtime", () => ({
  startReferrals: vi.fn(),
  referralStore: () => ({ close: vi.fn() }),
}));
vi.mock("@/server/packSplit/runtime", () => ({ startSplitRunner: vi.fn() }));
vi.mock("@/server/rooms/funded", () => ({ startFundedRooms: vi.fn() }));

vi.mock("@/server/checkout/runtime", () => ({
  checkoutRoutes: () => ({ routes: {} }),
  closeCheckout: vi.fn(),
}));
vi.mock("@/server/saleAllowanceRuntime", () => ({ watchSaleAllowance: vi.fn() }));

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.clearAllMocks();
});

it("starts the Pack Split runner when Next registers the Node server", async () => {
  vi.stubEnv("NEXT_RUNTIME", "nodejs");
  await register();
  expect(startSplitRunner).toHaveBeenCalledOnce();
});

it("fails held startup if background construction fails", async () => {
  vi.stubEnv("NEXT_RUNTIME", "nodejs");
  vi.stubEnv("KASOR_MODE", "held");
  vi.mocked(startSplitRunner).mockRejectedValueOnce(new Error("broken background service"));
  await expect(register()).rejects.toThrow("broken background service");
});

it("drains the in-flight cycle and refuses new work during shutdown", async () => {
  const { cycle, drainCycles } = await import("@/server/originWork");
  const task = Promise.withResolvers<void>();
  const closed = vi.fn();
  const later = vi.fn();
  cycle(() => task.promise);
  const drained = drainCycles().then(closed);
  cycle(later);
  await Promise.resolve();
  expect(later).not.toHaveBeenCalled();
  expect(closed).not.toHaveBeenCalled();
  task.resolve();
  await drained;
  expect(closed).toHaveBeenCalledOnce();
});

it.each(["held", "enabled"])("logs the %s invocation only after background startup", async (mode) => {
  vi.stubEnv("NEXT_RUNTIME", "nodejs");
  vi.stubEnv("KASOR_MODE", mode);
  vi.stubEnv("KASOR_COMMIT", "commit");
  const logged = vi.spyOn(console, "log").mockImplementation(() => {});
  await register();
  expect(startSplitRunner).toHaveBeenCalledBefore(logged);
  expect(logged).toHaveBeenCalledWith(JSON.stringify({ msg: `origin-${mode}`, commit: "commit" }));
});

it("refuses to publish readiness when Purchase construction stopped after opening its store", async () => {
  vi.stubEnv("NEXT_RUNTIME", "nodejs");
  vi.stubEnv("KASOR_MODE", "enabled");
  const { purchases } = await import("@/server/purchases/runtime");
  vi.mocked(purchases).mockReturnValueOnce({ paused: "startup failed", configured: true });
  await expect(register()).rejects.toThrow("Origin records unavailable");
});

it("does not load social code without a file", async () => {
  vi.stubEnv("NEXT_RUNTIME", "nodejs");
  vi.stubEnv("SOCIAL_DB_FILE", undefined);
  const load = vi.fn(() => ({ startSocial: vi.fn(), stopSocial: vi.fn() }));
  vi.doMock("@/server/social/runtime", load);
  try {
    await register();
    expect(load).not.toHaveBeenCalled();
  } finally {
    vi.doUnmock("@/server/social/runtime");
  }
});

it("closes checkout and purchases even if social close fails", async () => {
  vi.stubEnv("NEXT_RUNTIME", "nodejs");
  vi.stubEnv("KASOR_MODE", "enabled");
  vi.stubEnv("SOCIAL_DB_FILE", "configured");
  const abortSocial = vi.fn();
  const stopSocial = vi.fn(() => {
    throw Error("close failed");
  });
  vi.doMock("@/server/social/runtime", () => ({ startSocial: vi.fn(), abortSocial, stopSocial }));
  try {
    const { closeCheckout } = await import("@/server/checkout/runtime");
    const { stopPurchases } = await import("@/server/purchases/runtime");
    await register();
    await expect(Reflect.get(globalThis, Symbol.for("kasor.shutdown"))(Promise.resolve())).rejects.toThrow(
      "close failed",
    );
    expect(closeCheckout).toHaveBeenCalledOnce();
    expect(stopPurchases).toHaveBeenCalledOnce();
    expect(abortSocial).toHaveBeenCalledBefore(stopSocial);
  } finally {
    vi.doUnmock("@/server/social/runtime");
  }
});
