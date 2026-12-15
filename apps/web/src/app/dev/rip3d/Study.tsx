import type { MouseEvent, PointerEvent } from "react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Button } from "@/components/Button";
import { PackFace } from "@/components/PackArt";
import { Rip3D, type Rip3DProps } from "@/components/rip3d/Rip3D";
import { packFaceUrl } from "@/lib/packFace";
import { cardTextureSrc } from "@/lib/rip3d/cardImage";
import { packPlace, STAGE_ARTS, stageArt } from "@/lib/rip3d/stage";
import { tearableStage } from "@/lib/rip3d/words";
import { advance, clamp, playbackStep, release, type Study } from "./motion";
import "./study.css";

const options = ["current", "peel", "snap", "glide"] as const;
type Choice = (typeof options)[number];
const hint = {
  peel: "Pull down to peel, or tap",
  snap: "Pull across to snap, or tap",
  glide: "Slide up to lift, or tap",
};

type Props = {
  initial: string | null;
  run: number;
  finished: boolean;
  replay: () => void;
  rip: Rip3DProps;
  imageUrl: string;
};
export default function Selector({ initial, run, finished, replay, rip, imageUrl }: Props) {
  const [choice, setChoice] = useState<Choice>(() => options.find((item) => item === initial) ?? "current");
  const [speed, setSpeed] = useState(1);
  const [force, setForce] = useState(1);
  const [reduce, setReduce] = useState(matchMedia("(prefers-reduced-motion: reduce)").matches);
  useEffect(() => {
    const media = matchMedia("(prefers-reduced-motion: reduce)");
    const change = () => setReduce(media.matches);
    media.addEventListener("change", change);
    return () => media.removeEventListener("change", change);
  }, []);
  const still = reduce || rip.reducedMotion;
  return (
    <>
      <nav className="opening-options" aria-label="Replay opening">
        {options.map((item) => (
          <Button
            key={item}
            type="button"
            size="chip"
            selected={choice === item}
            onClick={() => {
              setChoice(item);
              replay();
            }}
          >
            {item}
          </Button>
        ))}
      </nav>
      {run > 0 &&
        !finished &&
        (choice === "current" ? (
          <Rip3D key={run} {...rip} reducedMotion={still} />
        ) : (
          <>
            <Opening
              key={run}
              kind={choice}
              speed={speed}
              force={force}
              rip={rip}
              imageUrl={imageUrl}
              still={!!still || !!rip.forceNoWebgl}
            />
            {!still && (
              <div className="opening-settings">
                <select aria-label="Speed" value={speed} onChange={(e) => setSpeed(Number(e.target.value))}>
                  <option value="0.75">0.75×</option>
                  <option value="1">1×</option>
                  <option value="1.25">1.25×</option>
                </select>
                <select
                  aria-label="Intensity"
                  value={force}
                  onChange={(e) => setForce(Number(e.target.value))}
                >
                  <option value="0.55">Soft</option>
                  <option value="1">Regular</option>
                  <option value="1.35">Strong</option>
                </select>
              </div>
            )}
          </>
        ))}
    </>
  );
}

function Opening({
  kind,
  speed,
  force,
  rip,
  imageUrl,
  still,
}: {
  kind: Study;
  speed: number;
  force: number;
  rip: Rip3DProps;
  imageUrl: string;
  still: boolean;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const latest = useRef({ rip, speed, force });
  latest.current = { rip, speed, force };
  const [view, setView] = useState({ width: innerWidth, height: innerHeight });
  const [loaded, setLoaded] = useState(false);
  const [failed, setFailed] = useState(false);
  const [action, setAction] = useState<"idle" | "open" | "skip">("idle");
  const opened = action !== "idle";
  const [waiting, setWaiting] = useState(false);
  const flat = failed || still;
  const { price } = rip;
  const { category, sealPath, sealImage, sealName } = rip;
  const face = useMemo(
    () => ({ price, category, sealPath, sealImage, sealName }),
    [price, category, sealPath, sealImage, sealName],
  );
  const place = packPlace(view);
  const door = stageArt(view);
  const bg = STAGE_ARTS[door.art].sharp;
  const input = useRef({ pull: 0, side: 1, down: false, openedAt: 0, skip: false });
  const drag = useRef<{ id: number; x: number; y: number; distance: number }>(undefined);
  const complete = useRef(false);
  const disabled = !tearableStage(rip.stage);
  const open = useCallback(
    (skip = false) => {
      if (disabled) return;
      const i = input.current;
      i.openedAt ||= performance.now();
      i.skip ||= skip;
      i.down = false;
      drag.current = undefined;
      setAction(i.skip ? "skip" : "open");
    },
    [disabled],
  );
  useEffect(() => {
    const resize = () => setView({ width: innerWidth, height: innerHeight });
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") open(true);
    };
    window.addEventListener("resize", resize);
    window.addEventListener("keydown", key);
    return () => {
      window.removeEventListener("resize", resize);
      window.removeEventListener("keydown", key);
    };
  }, [open]);
  const finish = useCallback(() => {
    if (complete.current) return;
    complete.current = true;
    latest.current.rip.onHandOver();
    latest.current.rip.onDone();
  }, []);
  const direct = (opened && flat) || action === "skip";
  useEffect(() => {
    if (direct && rip.card) finish();
  }, [direct, rip.card, finish]);
  useEffect(() => {
    const el = canvas.current;
    if (!el || flat || direct) return;
    let cancelled = false;
    const lost = () => setFailed(true);
    el.addEventListener("webglcontextlost", lost);
    let scene: ReturnType<typeof import("./scene").createScene> | undefined;
    let frame = 0;
    const image = async (src: string) => {
      const img = new Image();
      img.src = src;
      await img.decode();
      return img;
    };
    async function load(target: HTMLCanvasElement) {
      const [mod, pack, card] = await Promise.all([
        import("./scene"),
        packFaceUrl(face).then(image),
        image(cardTextureSrc(imageUrl)),
      ]);
      if (cancelled) return;
      scene = mod.createScene(target, kind, pack, card);
      window.addEventListener("resize", scene.resize);
      let last = performance.now(),
        ms = 0;
      let phase = "idle";
      function tick(now: number) {
        if (cancelled || !scene || complete.current) return;
        const dt = playbackStep(now, last, input.current.openedAt);
        last = now;
        const i = input.current;
        const { rip, speed, force } = latest.current;
        if (!i.down && !i.openedAt) i.pull *= Math.exp(-dt / 65);
        if (i.openedAt) {
          const next = advance(kind, ms, dt * speed, !!rip.card, i.skip);
          ms = next.ms;
          if (next.phase !== phase) setWaiting(next.phase === "wait");
          phase = next.phase;
        }
        if (target.dataset.phase !== phase) target.dataset.phase = phase;
        scene.renderPose(ms, i.pull, force, i.side, i.openedAt ? rip.getSlabRect() : undefined);
        if (phase === "done") return finish();
        frame = requestAnimationFrame(tick);
      }
      const visibility = () => {
        cancelAnimationFrame(frame);
        last = performance.now();
        if (!document.hidden) frame = requestAnimationFrame(tick);
      };
      document.addEventListener("visibilitychange", visibility);
      cleanup = () => document.removeEventListener("visibilitychange", visibility);
      tick(last);
      setLoaded(true);
    }
    let cleanup = () => {};
    load(el).catch(() => {
      if (!cancelled) setFailed(true);
    });
    return () => {
      cancelled = true;
      el.removeEventListener("webglcontextlost", lost);
      cleanup();
      cancelAnimationFrame(frame);
      if (scene) {
        window.removeEventListener("resize", scene.resize);
        scene.dispose();
      }
    };
  }, [flat, direct, kind, face, imageUrl, finish]);
  return (
    <div className="rip3d study-opening">
      <div className="rip3d-backdrop">
        <div
          className="rip3d-door-frame"
          style={{
            left: door.left,
            top: door.top,
            width: door.width,
            height: door.height,
            backgroundImage: `url(${bg.door})`,
            backgroundSize: "cover",
          }}
        >
          <div className="rip3d-door-glow" style={{ background: rip.accent, maskImage: `url(${bg.glow})` }} />
        </div>
      </div>
      {(!loaded || flat) && (
        <div className="rip3d-flat-move" style={place}>
          <PackFace {...face} />
        </div>
      )}
      {!flat && <canvas ref={canvas} />}
      <Button
        type="button"
        variant="quiet"
        className="opening-touch"
        aria-label="Open Pack"
        disabled={disabled || opened}
        onClick={(e: MouseEvent<HTMLButtonElement>) => {
          if (e.detail === 0) open();
        }}
        onPointerDown={(e: PointerEvent<HTMLButtonElement>) => {
          if (!e.isPrimary || e.button !== 0) return;
          e.currentTarget.setPointerCapture(e.pointerId);
          drag.current = { id: e.pointerId, x: e.clientX, y: e.clientY, distance: 0 };
          input.current.down = true;
          input.current.pull = 0.08;
        }}
        onPointerMove={(e: PointerEvent<HTMLButtonElement>) => {
          const d = drag.current;
          if (!d || d.id !== e.pointerId) return;
          const dx = e.clientX - d.x,
            dy = e.clientY - d.y;
          d.distance = Math.max(d.distance, Math.hypot(dx, dy));
          const i = input.current;
          i.side = kind === "snap" && dx < 0 ? -1 : 1;
          i.pull = clamp(
            (kind === "snap" ? Math.abs(dx) : kind === "peel" ? dy : -dy) / Math.min(200, place.width * 0.6),
          );
        }}
        onPointerCancel={() => {
          input.current.down = false;
          drag.current = undefined;
        }}
        onPointerUp={(e: PointerEvent<HTMLButtonElement>) => {
          const d = drag.current;
          if (!d || d.id !== e.pointerId) return;
          input.current.down = false;
          drag.current = undefined;
          if (release(d.distance, input.current.pull)) open();
        }}
        onLostPointerCapture={() => {
          input.current.down = false;
          drag.current = undefined;
        }}
      />
      <p className="opening-hint" role="status" style={{ top: place.top - 40 }}>
        {waiting || (direct && !rip.card)
          ? "Your Card is on its way"
          : opened
            ? ""
            : flat
              ? "Tap to open"
              : hint[kind]}
      </p>
      <Button size="small" className="rip3d-skip" disabled={disabled} onClick={() => open(true)}>
        Skip
      </Button>
    </div>
  );
}
