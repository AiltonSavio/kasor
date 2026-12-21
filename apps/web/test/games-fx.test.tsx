// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { BattleArt } from "@/components/tokens/GameArt";
import { GameFx } from "@/components/tokens/GameFx";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

it.each([
  ["battle", 100],
  ["battle", 300],
  ["room", 100],
  ["room", 300],
  ["split", 100],
] as const)(
  "freezes %s (%ipx) at the same seeded frame and only animates while visible",
  async (scene, width) => {
    const height = width;
    const host = document.createElement("div");
    const root = createRoot(host);
    const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
    let reduced = false;
    let hidden = false;
    let intersect: (visible: boolean) => void = () => {};
    const frames = new Map<number, FrameRequestCallback>();
    let id = 0;
    const points: number[][] = [];
    const tips: number[][] = [];
    const origins: number[][] = [];
    const dots: number[][] = [];
    const curves = vi.fn();
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
      return this.classList.contains("slab-contact")
        ? new DOMRect(20 + width * 0.46, 20 + height * 0.31, 0, 0)
        : new DOMRect(20, 20, width, height);
    });
    const gradient = () => ({ addColorStop: () => {} });
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(function (
      this: HTMLCanvasElement,
    ) {
      return new Proxy(
        {
          canvas: this,
          bezierCurveTo: curves,
          createRadialGradient: gradient,
          createLinearGradient: gradient,
          translate: (x: number, y: number) => origins.push([x, y]),
          arc: (x: number, y: number) => dots.push([x, y]),
          lineTo: (x: number, y: number) => tips.push([x, y]),
          moveTo: (x: number, y: number) => points.push([x, y]),
        } as unknown as CanvasRenderingContext2D,
        { get: (ctx, key) => Reflect.get(ctx, key) ?? (() => {}) },
      );
    });
    vi.spyOn(window, "matchMedia").mockReturnValue(motion);
    vi.spyOn(motion, "matches", "get").mockImplementation(() => reduced);
    vi.spyOn(document, "hidden", "get").mockImplementation(() => hidden);

    vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
      frames.set(++id, callback);
      return id;
    });
    vi.stubGlobal("cancelAnimationFrame", (n: number) => frames.delete(n));
    vi.stubGlobal(
      "ResizeObserver",
      class {
        constructor(private callback: ResizeObserverCallback) {}
        observe() {
          this.callback(
            [{ contentRect: { width, height } } as ResizeObserverEntry],
            this as unknown as ResizeObserver,
          );
        }
        disconnect() {}
      },
    );
    vi.stubGlobal(
      "IntersectionObserver",
      class {
        constructor(callback: IntersectionObserverCallback) {
          intersect = (visible) =>
            callback(
              [{ isIntersecting: visible } as IntersectionObserverEntry],
              this as unknown as IntersectionObserver,
            );
        }
        observe() {}
        disconnect() {}
      },
    );
    try {
      await act(async () =>
        root.render(
          scene === "battle" ? (
            <BattleArt loading />
          ) : (
            <div>
              <GameFx scene={scene} />
            </div>
          ),
        ),
      );
      intersect(true);
      expect(frames.size).toBe(1);
      points.length = 0;
      const started = performance.now();
      const samples = new Map<number, number[][]>();
      const poses = new Map<number, string>();
      const box = host.querySelector("canvas")?.parentElement;
      const property = scene === "battle" ? "--gap" : scene === "split" ? "--open" : "--shuffle";
      for (let step = 1; step <= 178; step++) {
        const next = frames.get(id);
        frames.clear();
        next?.(started + step * 40);
        if (scene === "battle" && (step === 26 || step === 101)) {
          const left = Number(box?.style.getPropertyValue("--left-jolt"));
          const right = Number(box?.style.getPropertyValue("--right-jolt"));
          expect(Math.abs(right - left)).toBeGreaterThan(0.05);
          expect(Number(box?.style.getPropertyValue("--squash"))).toBeLessThan(1);
        }
        if (scene === "room") {
          if (step === 26 || step === 114) expect(dots).toHaveLength(0);
          if (step === 65 || step === 178) expect(dots).toContainEqual([150, 221]);
        }
        dots.length = 0;
        if ([1, 17, 26, 33, 35, 39, 65, 76, 92, 101, 108, 110, 114, 178].includes(step)) {
          samples.set(step, points.splice(0));
          poses.set(step, box?.style.getPropertyValue(property) ?? "");
        }
        points.length = 0;
        const scheduled = id;
        intersect(true);
        expect(id).toBe(scheduled);
      }
      if (scene === "battle") {
        for (const step of [1, 76]) {
          expect(samples.get(step)).toHaveLength(0);
          expect(Number(poses.get(step))).toBeGreaterThan(0);
          expect(Number(poses.get(step + 16))).toBeGreaterThan(2.7 * Number(poses.get(step)));
          expect(poses.get(step + 25)).toBe("0");
          expect(samples.get(step + 25)?.length).toBeGreaterThanOrEqual(80);
          expect(poses.get(step + 32)).toBe("0");
          expect(poses.get(step + 34)).toBe("0");
          expect(Number(poses.get(step + 38))).toBeGreaterThan(0);
        }
      } else if (scene === "split") {
        for (const step of [1, 114]) {
          expect(poses.get(step)).toBe("0");
          expect(samples.get(step)).toHaveLength(0);
        }
        expect(samples.get(26)?.length).toBeGreaterThan(0);
        expect(samples.get(26)?.length).toBeLessThan(samples.get(65)?.length ?? 0);
        expect(poses.get(65)).toBe("1");
        expect(poses.get(178)).toBe("1");
      } else {
        expect(poses.get(1)).not.toBe(poses.get(65));
        expect(samples.get(65)?.length).toBeGreaterThan(60);
        expect(samples.get(178)?.length).toBeGreaterThan(60);
      }
      intersect(false);
      curves.mockClear();
      vi.stubGlobal("__FX_STILL__", true);
      points.length = 0;
      tips.length = 0;
      origins.length = 0;
      intersect(true);
      expect(frames.size).toBe(0);
      if (scene === "room") expect(curves).toHaveBeenCalled();
      if (scene === "battle") {
        const [x, y] = origins[0];
        expect(x).toBeCloseTo(0.46 * 300);
        expect(y).toBeCloseTo(93);
        const ends = tips.filter((_, i) => i % 3 === 1);
        for (const [i, [a, b]] of ends.entries()) {
          const [u, v] = points[i];
          expect(Math.hypot(((a - u) * width) / 300, ((b - v) * height) / 300)).toBeGreaterThanOrEqual(
            width * 0.08,
          );
        }
        const heads = ends.filter(
          ([a, b]) => a + x > 0 && a + x < 300 && b + y > 0 && b + y < 300 && Math.hypot(a, b) > 18,
        );
        expect(heads.length).toBeGreaterThanOrEqual(80);
        expect(Math.max(...heads.map(([a]) => a)) - Math.min(...heads.map(([a]) => a))).toBeGreaterThan(150);
      }
      expect(points.length).toBeGreaterThan(20);
      const frozen = points.splice(0);
      vi.stubGlobal("__FX_STILL__", false);
      intersect(false);
      expect(frames.size).toBe(0);
      intersect(true);
      expect(frames.size).toBe(1);
      const advance = (now: number) => {
        const frame = frames.get(id);
        frames.clear();
        frame?.(now);
      };
      const now = performance.now();
      advance(now + 10);
      expect(points).toHaveLength(0);
      advance(now + 40);
      expect(points.length).toBeGreaterThan(20);
      expect(points.splice(0)).not.toEqual(frozen);
      hidden = true;
      document.dispatchEvent(new Event("visibilitychange"));
      expect(frames.size).toBe(0);
      hidden = false;
      document.dispatchEvent(new Event("visibilitychange"));
      expect(frames.size).toBe(1);
      reduced = true;
      motion.dispatchEvent(new Event("change"));
      expect(frames.size).toBe(0);
      expect(points).toEqual(frozen);
      reduced = false;
      motion.dispatchEvent(new Event("change"));
      expect(frames.size).toBe(1);
      intersect(false);
      expect(frames.size).toBe(0);
    } finally {
      act(() => root.unmount());
      vi.restoreAllMocks();
      vi.unstubAllGlobals();
    }
  },
);
