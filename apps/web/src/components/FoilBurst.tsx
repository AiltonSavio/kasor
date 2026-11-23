"use client";

import { useEffect, useRef } from "react";
import { foilPieces } from "@/lib/ripMotion";

const DURATION_MS = 2600;

/** Pieces of foil falling over the Card's screen once after a rip. A canvas, removed by `onDone` when it has fallen. */
export function FoilBurst({ onDone }: { onDone: () => void }) {
  const ref = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = ref.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) {
      onDone();
      return;
    }
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = window.innerWidth;
    const h = window.innerHeight;
    canvas.width = w * dpr;
    canvas.height = h * dpr;
    ctx.scale(dpr, dpr);
    const pieces = foilPieces(w < 600 ? 70 : 120, w);
    const start = performance.now();
    let last = start;
    let frame = 0;
    const tick = (now: number) => {
      const dt = Math.min((now - last) / 1000, 0.05);
      last = now;
      const t = now - start;
      ctx.clearRect(0, 0, w, h);
      for (const p of pieces) {
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        p.vy += 260 * dt;
        p.angle += p.spin * dt;
        const flash = 0.55 + 0.45 * Math.abs(Math.sin(p.angle * 2));
        ctx.save();
        ctx.globalAlpha = Math.max(0, Math.min(1, (DURATION_MS - t) / 600));
        ctx.translate(p.x, p.y);
        ctx.rotate(p.angle);
        ctx.scale(1, Math.abs(Math.cos(p.angle * 1.7)) * 0.8 + 0.2);
        ctx.fillStyle = `hsl(${p.hue} 95% ${Math.round(45 + 25 * flash)}%)`;
        ctx.fillRect(-p.size / 2, -p.size / 3, p.size, (p.size * 2) / 3);
        ctx.restore();
      }
      if (t < DURATION_MS) frame = requestAnimationFrame(tick);
      else onDone();
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [onDone]);

  return <canvas ref={ref} className="foil-burst" />;
}
