"use client";

import { type CSSProperties, useEffect, useRef, useState } from "react";
import { type RibbonFrom, useRibbon } from "@/lib/data/ribbon";
import type { Ribbon } from "@/lib/ribbon";
import { bandHeight, drawTape, RING, RING_COLOURS, RING_PERIOD_S } from "@/lib/rip3d/ring";
import { useRibbonTape } from "@/lib/useRibbonTape";

type Tape = { url: string; aspect: number };

const tapeCache = new Map<string, Tape>();

function cachedTape(content: Parameters<typeof drawTape>[0], font: string): Tape {
  const key = `${content?.key ?? ""}\0${font}`;
  const hit = tapeCache.get(key);
  if (hit) return hit;
  const t = drawTape(content, font);
  const tape = { url: t.canvas.toDataURL("image/png"), aspect: t.aspect };
  if (tapeCache.size >= 64) {
    const oldest = tapeCache.keys().next().value;
    if (oldest !== undefined) tapeCache.delete(oldest);
  }
  tapeCache.set(key, tape);
  return tape;
}

/**
 * The yellow ribbon round a slab: the Destination token the Card was bought for (`from`), else Kasor's wordmark. A
 * fixture passes fixed words as `ribbon`: only a ring whose words come from a live price carries `data-ticker`, which
 * the screenshot checks hide.
 */
export function TickerRing({ from, ribbon }: { from: RibbonFrom; ribbon?: Ribbon }) {
  const host = useRef<HTMLDivElement>(null);
  const [tape, setTape] = useState<Tape>();
  const [width, setWidth] = useState(0);
  const [delay, setDelay] = useState(0);

  const read = useRibbon(ribbon ? { destination: null } : from);
  const content = useRibbonTape(ribbon ?? read);
  // Until the words are read the band turns plain, so a slab never waits bare and never keeps another Card's words.
  useEffect(() => {
    setTape(cachedTape(content, getComputedStyle(document.body).fontFamily));
  }, [content]);

  useEffect(() => {
    setDelay(
      -((((document.timeline.currentTime as number | null) ?? performance.now()) / 1000) % RING_PERIOD_S),
    );
  }, []);

  useEffect(() => {
    const slab = host.current?.parentElement;
    if (!slab) return;
    const measure = () => setWidth(slab.getBoundingClientRect().width);
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(slab);
    window.addEventListener("resize", measure);
    return () => {
      ro.disconnect();
      window.removeEventListener("resize", measure);
    };
  }, []);

  useEffect(() => {
    const el = host.current;
    if (!el) return;
    let visible = true;
    let shown = true;
    const apply = () => el.classList.toggle("ring-paused", !(visible && shown));
    const watcher = new IntersectionObserver((entries) => {
      visible = entries.some((e) => e.isIntersecting);
      apply();
    });
    watcher.observe(el);
    const onVisibility = () => {
      shown = document.visibilityState === "visible";
      apply();
    };
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      watcher.disconnect();
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, []);

  const n = RING.segments;
  const radius = RING.radius * width;
  const panelW = ((2 * Math.PI * radius) / n) * 1.03;
  const panelH = tape ? bandHeight(tape.aspect) * width : 0;
  const style = {
    "--ring-y": RING.centreY,
    "--ring-segments": RING.segments,
    "--ring-tx": `${-RING.tiltX}rad`,
    "--ring-tz": `${-RING.tiltZ}rad`,
    "--ring-period": `${RING_PERIOD_S}s`,
    "--ring-delay": `${delay.toFixed(3)}s`,
    "--pw": `${panelW}px`,
    "--ph": `${panelH}px`,
    "--tape": tape ? `url(${tape.url})` : "none",
    "--inside": RING_COLOURS.inside,
  } as CSSProperties;

  return (
    <div
      ref={host}
      className="ring"
      data-ticker={ribbon ? undefined : (content?.text ?? "")}
      data-ribbon={content ? (content.mark === "kasor" ? "kasor" : "token") : "pending"}
      style={style}
      aria-hidden="true"
    >
      {tape && width > 0 ? (
        <div className="ring-orbit">
          <div className="ring-spin">
            {Array.from({ length: n }, (_, i) => (
              <div
                // biome-ignore lint/suspicious/noArrayIndexKey: a fixed ring of identical panels
                key={i}
                className="ring-panel"
                style={{ transform: `rotateY(${(i * 360) / n}deg) translateZ(${radius}px)` }}
              >
                <div className="ring-face out" style={{ backgroundPositionX: `${(i / (n - 1)) * 100}%` }} />
                <div className="ring-face in" />
              </div>
            ))}
          </div>
        </div>
      ) : null}
    </div>
  );
}
