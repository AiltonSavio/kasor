// DEV ONLY: MatchPlay's Rip scene, unmodified, to judge the port against the original. `?tier=10|25|50|100`, `?at=<ms>`.
"use client";

import { notFound } from "next/navigation";
import { useEffect, useRef } from "react";
import * as THREE from "three";
import { RipScene, type RipTextures } from "@/vendor/matchplay-pack3d";

export default function Page() {
  if (process.env.NODE_ENV === "production") notFound();
  const phone = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const hint = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const box = phone.current;
    const el = canvas.current;
    if (!box || !el) return;
    let cancelled = false;
    let frame = 0;
    let scene: RipScene | undefined;
    const renderer = new THREE.WebGLRenderer({ canvas: el, antialias: true });
    const params = new URLSearchParams(location.search);
    const tier = ["10", "25", "50", "100"].includes(params.get("tier") ?? "") ? params.get("tier") : "25";
    const load = (name: string) => new THREE.TextureLoader().loadAsync(`/dev-matchplay/${name}`);
    Promise.all([
      load(`pack-${tier}-front.png`),
      load(`pack-${tier}-back.png`),
      load("card-front.png"),
      load("card-back.png"),
      load("backdrop-green.jpg"),
    ]).then(([packFront, packBack, cardFront, cardBack, backdrop]) => {
      if (cancelled) return;
      const textures: RipTextures = { packFront, packBack, cardFront, cardBack, backdrop };
      const size = () => ({ width: box.clientWidth, height: box.clientHeight });
      const s = new RipScene({
        renderer,
        ...size(),
        textures,
        onPhase: (phase) => box.setAttribute("data-phase", phase),
      });
      scene = s;
      const fitView = () => {
        const { width, height } = size();
        renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2.5));
        renderer.setSize(width, height, false);
        s.resize(width, height);
      };
      fitView();
      window.addEventListener("resize", fitView);
      const at = (e: PointerEvent) => {
        const r = box.getBoundingClientRect();
        return [(e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height] as const;
      };
      box.addEventListener("pointerdown", (e) => {
        if ((e.target as HTMLElement).closest("button")) return;
        box.setPointerCapture(e.pointerId);
        s.pointerDown(...at(e));
      });
      box.addEventListener("pointermove", (e) => s.pointerMove(...at(e)));
      box.addEventListener("pointerup", () => s.pointerUp());
      Object.assign(window, { ripScene: s });
      const manual = params.get("manual") === "1";
      if (manual) {
        let clock = 0;
        Object.assign(window, {
          __advance: (ms: number) => {
            clock += ms;
            s.update(clock);
          },
        });
      } else {
        const tick = (now: number) => {
          s.update(now);
          frame = requestAnimationFrame(tick);
        };
        frame = requestAnimationFrame(tick);
      }
    });
    return () => {
      cancelled = true;
      cancelAnimationFrame(frame);
      scene?.dispose();
      renderer.dispose();
    };
  }, []);

  return (
    <div className="mp-port" ref={phone} data-phase="idle">
      <canvas ref={canvas} className="mp-canvas" />
      <div ref={hint} className="mp-hint">
        Swipe across to rip
      </div>
      <button
        type="button"
        className="mp-skip"
        onClick={() => (window as unknown as { ripScene: RipScene }).ripScene?.skip()}
      >
        Skip
      </button>
    </div>
  );
}
