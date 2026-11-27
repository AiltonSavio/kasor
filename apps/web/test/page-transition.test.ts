import { afterEach, describe, expect, it, vi } from "vitest";
import { runPageTransition } from "../src/lib/pageTransition";

const skipped = () => Promise.reject(new DOMException("Transition was skipped", "AbortError"));

describe("a page transition skipped by the next one", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("leaves no rejected promise unhandled and still cleans up (the dev overlay's '2 Issues' after a rip)", async () => {
    const unhandled: unknown[] = [];
    const onUnhandled = (reason: unknown) => unhandled.push(reason);
    process.on("unhandledRejection", onUnhandled);
    const dataset: Record<string, string> = {};
    vi.stubGlobal("document", {
      documentElement: { dataset },
      startViewTransition: (update: () => Promise<void>) => {
        void update();
        // every promise a transition carries can reject when it is skipped (Bombadil, 2026-11-27: "Uncaught (in promise) AbortError")
        return { ready: skipped(), finished: skipped(), updateCallbackDone: skipped() };
      },
    });
    runPageTransition(() => {});
    expect(dataset.vt).toBe("forward");
    await new Promise((r) => setTimeout(r, 10));
    process.off("unhandledRejection", onUnhandled);
    expect(unhandled).toEqual([]);
    expect(dataset.vt).toBeUndefined();
  });
});
