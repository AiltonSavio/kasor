"use client";

import { type CSSProperties, useEffect, useRef, useState } from "react";
import { bandHeight, drawTape, RING, RING_COLOURS, RING_PERIOD_S } from "@/lib/rip3d/ring";
import { tickerLine } from "@/lib/ticker";
import { useMarketPrices } from "@/lib/useMarketPrices";

type Tape = { url: string; aspect: number };

/**
 * The ticker ring around the slab: a real ring in depth (CSS 3D), tilted, circling the card, the prices moving round it. Its far
 * half sits behind the slab and its near half in front, because the slab is a plane in the same 3D space; where the band's back
 * faces the viewer it is a plain darker band. It lives inside `.stage-slab`, which is the 3D space and sets the perspective.
 * Under reduced motion it stands still.
 */
export function TickerRing() {
  const host = useRef<HTMLDivElement>(null);
  const [tape, setTape] = useState<Tape>();
  const [width, setWidth] = useState(0);
  const [delay, setDelay] = useState(0);

  const quotes = useMarketPrices();
  const text = tickerLine(quotes);
  useEffect(() => {
    const t = drawTape(text, getComputedStyle(document.body).fontFamily);
    setTape({ url: t.canvas.toDataURL("image/png"), aspect: t.aspect });
  }, [text]);

  useEffect(() => {
    // Keep the ticker on the document clock when the Reveal is mounted again.
    setDelay(
      -((((document.timeline.currentTime as number | null) ?? performance.now()) / 1000) % RING_PERIOD_S),
    );
  }, []);

  useEffect(() => {
    const slab = host.current?.parentElement;
    if (!slab) return;
    // Only the slab's width is measured: the vanishing point is a fixed point of the slab (see `.has-ring`), never the window's
    // centre, so the ring keeps one pose however the page is scrolled or the browser's bars move.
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

  // The ring turns only while it can be seen: it stops when the tab is hidden or the slab has scrolled out of view.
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
    <div ref={host} className="ring" data-ticker={text} style={style} aria-hidden="true">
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
