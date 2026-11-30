import { afterEach, describe, expect, it, vi } from "vitest";
import { coverPage, runPageTransition } from "../src/lib/pageTransition";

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

// Ailton's Seeker, 2026-11-29: "whenever I enter the pack ripping screen, there's a weird blink that happens after a few seconds".
// The rip moved to the Card's address as a View Transition, so the whole window (the rip included) was captured, cross-faded and
// shifted 6 to 8 px for one frame and faded back.
describe("a page change while the rip covers the window", () => {
  afterEach(() => vi.unstubAllGlobals());

  const browser = () => {
    const started: string[] = [];
    vi.stubGlobal("document", {
      documentElement: { dataset: {} as Record<string, string> },
      startViewTransition: (update: () => Promise<void>) => {
        started.push("transition");
        void update();
        return {
          ready: Promise.resolve(),
          finished: Promise.resolve(),
          updateCallbackDone: Promise.resolve(),
        };
      },
    });
    return started;
  };

  it("changes the page at once, with no View Transition", () => {
    const started = browser();
    const uncover = coverPage();
    const go = vi.fn();
    runPageTransition(go);
    expect(go).toHaveBeenCalledTimes(1);
    expect(started).toEqual([]);
    expect(document.documentElement.dataset.vt).toBeUndefined();
    uncover();
  });

  it("is a View Transition again once the rip is gone, and uncovering twice counts once", () => {
    const started = browser();
    const first = coverPage();
    const second = coverPage();
    first();
    first();
    runPageTransition(() => {});
    expect(started).toEqual([]);
    second();
    runPageTransition(() => {});
    expect(started).toEqual(["transition"]);
  });
});
