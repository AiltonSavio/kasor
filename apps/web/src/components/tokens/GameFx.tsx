import { useEffect, useRef } from "react";

type Scene = "room" | "split" | "battle";
type Ink = CanvasRenderingContext2D;
const tau = Math.PI * 2;
const heat = ["#fffefa", "#ffe999", "#ffab36", "#ff671b", "#be320c"];

function emission(seed: number) {
  const random = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  return Array.from({ length: 90 }, () => ({
    phase: random(),
    life: 0.42 + random() * 0.65,
    angle: random() * tau,
    speed: random(),
    size: 0.45 + random() * 1.1,
  }));
}
const sparks = emission(378);

function glow(c: Ink, x: number, y: number, r: number, color: string, alpha: number) {
  const g = c.createRadialGradient(x, y, 0, x, y, r);
  g.addColorStop(0, color);
  g.addColorStop(0.32, `${color}88`);
  g.addColorStop(1, `${color}00`);
  c.globalAlpha = alpha;
  c.fillStyle = g;
  c.fillRect(x - r, y - r, r * 2, r * 2);
}

function flare(c: Ink, x: number, y: number, r: number, power: number) {
  glow(c, x, y, 4 * r, "#ff620e", power * 0.38);
  glow(c, x, y, 1.7 * r, "#ffac29", power * 0.86);
  glow(c, x, y, r, "#fff4af", power);
  glow(c, x, y, 0.53 * r, "#ffffff", 1);
}

function streak(c: Ink, x: number, y: number, dx: number, dy: number, width: number, age: number) {
  const length = Math.hypot(dx, dy) || 1;
  const nx = (dy * width) / length;
  const ny = (-dx * width) / length;
  const color = heat[Math.floor(age * heat.length)];
  c.globalAlpha = 1 - age * age;
  c.fillStyle = color;
  c.beginPath();
  c.moveTo(x - dx, y - dy);
  c.lineTo(x + nx, y - ny);
  c.lineTo(x + (dx / length) * width, y + (dy / length) * width);
  c.lineTo(x - nx, y + ny);
  c.fill();
  if (age < 0.75) glow(c, x, y, width * 4, "#ff9c2b", 0.52 * (1 - age));
}

type Point = { x: number; y: number };

function contactPoint(box: HTMLElement): Point {
  const scene = box.getBoundingClientRect();
  const [left, right] = Array.from(box.querySelectorAll(".slab-contact"), (node) =>
    node.getBoundingClientRect(),
  );
  return {
    x: (300 * ((left.left + right.left) / 2 - scene.left)) / scene.width,
    y: (300 * ((left.top + right.top) / 2 - scene.top)) / scene.height,
  };
}

function ease(t: number) {
  const u = Math.max(0, Math.min(1, t));
  return u * u * (3 - 2 * u);
}

function hookPath() {
  const path = [{ x: 116, y: 111 }];
  function curve(ax: number, ay: number, bx: number, by: number, x: number, y: number) {
    const start = path[path.length - 1];
    for (let i = 1; i <= 24; i++) {
      const t = i / 24,
        u = 1 - t;
      path.push({
        x: u ** 3 * start.x + 3 * u * u * t * ax + 3 * u * t * t * bx + t ** 3 * x,
        y: u ** 3 * start.y + 3 * u * u * t * ay + 3 * u * t * t * by + t ** 3 * y,
      });
    }
  }
  curve(99, 79, 146, 58, 173, 81);
  curve(194, 99, 181, 128, 165, 144);
  curve(151, 154, 150, 165, 150, 182);
  return path;
}
const hook = hookPath();

function gold(c: Ink, t: number, fade: number) {
  const pulse = 0.5 + 0.5 * Math.sin(t * 4);
  c.save();
  c.globalCompositeOperation = "source-over";
  c.globalAlpha = 1 - fade;
  const body = c.createLinearGradient(108, 75, 194, 183);
  body.addColorStop(0, "#ffdf80");
  body.addColorStop(0.32, "#fff2b7");
  body.addColorStop(0.55, "#ffcc56");
  body.addColorStop(0.86, "#e59a24");
  body.addColorStop(1, "#ffdc70");
  c.fillStyle = body;
  c.shadowBlur = c.canvas.width * (0.046 + 0.016 * pulse);
  c.shadowColor = "#ffac29";
  c.fill();
  c.shadowBlur = 0;
  c.lineJoin = "round";
  c.lineWidth = 3;
  c.strokeStyle = "#84430b";
  c.stroke();
  c.clip();
  c.lineWidth = 7;
  c.strokeStyle = "#fff5c9";
  c.stroke();
  c.lineWidth = 3;
  c.strokeStyle = "#ae600d";
  c.stroke();
  if (t > 2.1 && t < 3.25) {
    const x = 54 + 210 * ease((t - 2.1) / 1.15);
    const band = c.createLinearGradient(x - 18, 150, x + 18, 160);
    band.addColorStop(0, "#fffde000");
    band.addColorStop(0.5, "#fffde0de");
    band.addColorStop(1, "#fffde000");
    c.fillStyle = band;
    c.fillRect(94, 60, 119, 185);
  }
  c.restore();
}

function question(c: Ink, t: number, px: number) {
  const write = ease((t - 0.35) / 1.45);
  const fade = ease((t - 3.25) / 1.05);
  if (!write || fade === 1) return;
  const end = Math.floor(write * (hook.length - 1));
  const head = hook[end];
  c.save();
  if (write < 1) {
    c.beginPath();
    for (let i = 0; i <= end; i++) {
      const { x, y } = hook[i];
      c.moveTo(x + 21, y);
      c.ellipse(x, y, 21, 21, 0, 0, tau);
    }
    c.clip();
  }
  c.beginPath();
  c.moveTo(144, 185);
  c.bezierCurveTo(141, 153, 168, 141, 168, 106);
  c.bezierCurveTo(168, 86, 160, 77, 146, 77);
  c.bezierCurveTo(132, 77, 123, 84, 122, 91);
  c.bezierCurveTo(142, 94, 138, 124, 118, 124);
  c.bezierCurveTo(107, 124, 101, 116, 101, 104);
  c.bezierCurveTo(101, 81, 124, 66, 151, 66);
  c.bezierCurveTo(181, 66, 200, 82, 200, 105);
  c.bezierCurveTo(200, 143, 154, 146, 156, 185);
  c.closePath();
  gold(c, t, fade);
  c.restore();
  if (write < 1) flare(c, head.x, head.y, 10, 0.85);
  const pop = ease((t - 1.78) / 0.19);
  if (pop) {
    const settle = 1 - ease((t - 1.97) / 0.22);
    const radius = pop * (16 + 4 * settle);
    c.beginPath();
    c.arc(150, 221, radius, 0, tau);
    gold(c, t, fade);
    if (settle) flare(c, 150, 221, radius * settle, settle);
  }
  for (let i = 0; i < 32; i++) {
    const p = sparks[i];
    const age = (p.phase + t / p.life) % 1;
    const start = hook[Math.floor(end * (write < 1 ? 1 - p.phase * 0.3 : p.phase))];
    const drift = age * 32 + fade * 62;
    streak(
      c,
      start.x + Math.cos(p.angle) * drift,
      start.y + Math.sin(p.angle) * drift + (drift * drift) / 100,
      2 * Math.cos(p.angle),
      -4,
      Math.max(px * 0.5, p.size),
      age + (1 - age) * fade * 0.98,
    );
  }
}

const contactHold = 0.45;

function impact(c: Ink, t: number, origin: Point, px: number) {
  const pulse = 0.9 + 0.05 * Math.sin(34 * t) + 0.05 * Math.cos(53 * t);
  c.translate(origin.x, origin.y);
  const recoil = Math.max(0, t - contactHold);
  const count = Math.min(90, Math.round(80 + 10 / px));
  for (let i = 0; i < count; i++) {
    const p = sparks[i];
    const life = recoil / p.life;
    if (life >= 1) continue;
    const side = i % 2 ? 1 : -1;
    const angle = Math.PI * 0.4 + (p.speed - 0.5) * 1.96;
    const vx = side * Math.cos(angle),
      vy = side * Math.sin(angle);
    const reach = Math.min(
      (vx > 0 ? 294 - origin.x : origin.x - 6) / Math.abs(vx),
      (vy > 0 ? 292 - origin.y : origin.y - 6) / Math.abs(vy),
    );
    const travel = 0.25 + 0.58 * p.phase + (1 - Math.exp(-2.6 * t)) * 0.26;
    const distance = reach * (travel + 0.18 * life);
    const heading = Math.atan2(vy + life * 0.46, vx);
    const length = Math.max(px * 8, 24 + 36 * (0.5 + 0.5 * Math.sin(p.angle)));
    const radius = Math.max(0.55 * px, 0.85) * (0.8 + p.size * 0.46);
    streak(
      c,
      vx * distance,
      vy * distance + life * life * 46,
      Math.cos(heading) * length,
      Math.sin(heading) * length,
      radius,
      0.26 * p.phase + life * (1 - 0.26 * p.phase),
    );
  }
  if (recoil >= 0.33) return;
  c.save();
  const power = 1 - ease(recoil / 0.33);
  c.scale(power, power);
  glow(c, 0, 0, 75, "#ff670c", pulse);
  glow(c, 0, 0, 52, "#ffb528", pulse);
  c.save();
  c.rotate(Math.PI * 0.4);
  c.scale(1, 0.055);
  glow(c, 0, 0, 116, "#fff7aa", pulse);
  c.restore();
  const radius = Math.max(18, 6 * px);
  glow(c, 0, 0, radius * 1.6, "#ffef97", pulse);
  glow(c, 0, 0, radius, "#ffffff", 1);
  c.globalAlpha = 1;
  c.fillStyle = "#fff";
  c.beginPath();
  c.arc(0, 0, radius, 0, tau);
  c.fill();
  c.restore();
}

const seamLayers = [
  [34, 0.05],
  [18, 0.12],
  [8, 0.28],
  [2, 1],
] as const;

function seam(c: Ink, t: number, px: number, open: number) {
  c.translate(150, 150);
  const pulse = 0.82 + 0.14 * Math.sin(t * 2.5);
  for (let i = 0; i < 4; i++) {
    const reach = i % 2 ? 144 * ease((t - 1) / 0.32) : 92 * ease((t - 1.32) / 0.32);
    if (!reach) {
      c.rotate(Math.PI / 2);
      continue;
    }
    const beam = c.createLinearGradient(0, 0, reach, 0);
    beam.addColorStop(0, "#ffffff");
    beam.addColorStop(0.62, "#ffdf86");
    beam.addColorStop(1, "#ff800000");
    c.strokeStyle = beam;
    for (const [width, alpha] of seamLayers) {
      c.globalAlpha = alpha * pulse;
      c.lineWidth = width;
      c.beginPath();
      c.moveTo(0, 0);
      c.lineTo(reach, 0);
      c.stroke();
    }
    c.rotate(Math.PI / 2);
  }
  if (!open) return;
  for (let i = 0; i < 58 * open; i++) {
    const p = sparks[i];
    const age = (p.phase + (t * 0.33) / p.life) % 1;
    const drift = (i % 2 ? 1 : -1) * age * 114;
    const along = (p.speed - 0.5) * (i % 4 < 2 ? 220 : 130);
    const x = i % 4 < 2 ? drift : along;
    const y = i % 4 < 2 ? along : drift;
    streak(c, x, y + Math.sin(p.angle + t) * 5, x * 0.035, y * 0.035, Math.max(p.size, px * 0.65), age);
    if (i < 14) {
      c.save();
      c.rotate(p.angle + t * 0.19);
      c.scale(1, 0.03 + p.size * 0.035);
      glow(c, 0, 0, 90 + p.speed * 70, "#ffae41", (0.13 + 0.05 * Math.sin(2 * t + p.angle)) * pulse);
      c.restore();
    }
  }
  flare(c, 0, 0, 26 * open, pulse);
}

const orbitLayers = [
  [19, 0.2, "#ff811a"],
  [8, 0.63, "#ffb82e"],
  [4, 1, "#fffde6"],
] as const;

function orbit(c: Ink, back: Ink, t: number, px: number) {
  const head = 2.52 + (t * tau) / 4.5;
  for (const ctx of [c, back]) {
    ctx.translate(150, 150);
    ctx.rotate(-0.32);
  }
  for (let i = 100; i >= 0; i--) {
    const angle = head - i * 0.062;
    const ctx = Math.sin(angle) > 0 ? c : back;
    const power = 0.44 * (1 - i / 101) ** 1.25;
    for (const [width, alpha, color] of orbitLayers) {
      ctx.lineWidth = width * Math.min(px, 2.3) * (1 - i / 125);
      ctx.strokeStyle = color;
      ctx.globalAlpha = alpha * power;
      ctx.beginPath();
      ctx.ellipse(0, 0, 147, 60, 0, angle - 0.066, angle);
      ctx.stroke();
    }
  }
  for (let i = 0; i < 27; i++) {
    const p = sparks[i];
    const age = (p.phase + (t / p.life) * 0.63) % 1;
    const angle = head - age * 3.6;
    const ctx = Math.sin(angle) > 0 ? c : back;
    const x = Math.cos(angle) * 147 + age * 28 * Math.cos(p.angle);
    const y = Math.sin(angle) * 60 + age * 48 * Math.sin(p.angle) + age ** 2 * 48;
    const twinkle = (1 + Math.sin(t * 9 + p.angle)) / 2;
    const size = Math.max(px, 1.4) * (0.4 + twinkle * 0.6);
    glow(ctx, x, y, 4 * size, "#ffac32", 0.55 * (1 - age));
    streak(ctx, x, y, 0, size * 4, size, age * 0.75);
    streak(ctx, x, y, size * 3, 0, size * 0.65, age * 0.75);
  }
  const leader = Math.sin(head) > 0 ? c : back;
  const x = 147 * Math.cos(head);
  const y = 60 * Math.sin(head);
  glow(leader, x, y, 13 + Math.sin(t * 9), "#ffac1d", 1);
  glow(leader, x, y, 10, "#fff8a6", 1);
  glow(leader, x, y, 6, "#ffffff", 1);
}

function clear(ctx: Ink) {
  ctx.setTransform(ctx.canvas.width / 300, 0, 0, ctx.canvas.height / 300, 0, 0);
  ctx.clearRect(0, 0, 300, 300);
  ctx.globalCompositeOperation = "lighter";
}

function shuffle(box: HTMLElement, c: Ink, back: Ink, t: number, px: number) {
  const phase = t % 4.5;
  const side = t % 9 < 4.5 ? 1 : -1;
  const swap = ease((phase - 0.3) / 1.7);
  box.style.setProperty("--shuffle", String(side * (2 * swap - 1)));
  box.style.setProperty("--lift", `${side * 9 * Math.sin(Math.PI * swap)}%`);
  box.style.setProperty("--front", side === 1 ? "1" : "0");
  box.style.setProperty("--foil", `${phase * 48 - 55}%`);
  clear(back);
  c.save();
  orbit(c, back, t, px);
  c.restore();
  question(c, phase, px);
}

function split(box: HTMLElement, c: Ink, t: number, px: number) {
  const open = (1 - (1 - ease((t - 1.6) / 0.62)) ** 2) * (1 - ease((t - 3.36) / 0.75));
  box.style.setProperty("--open", String(open));
  box.toggleAttribute("data-whole", !open);
  box.style.setProperty("--light", String(1 - ease((t - 3.6) / 0.51)));
  if (t > 1 && t < 4.11) seam(c, t, px, open);
  if (t >= 4.11 && t < 4.4) {
    box.style.setProperty("--light", String(1 - ease((t - 4.11) / 0.29)));
    flare(c, 150, 150, 25, 0.65);
  }
}

function strike(box: HTMLElement, c: Ink, age: number, px: number, origin?: Point) {
  const pull = ease((age + 0.75) / 0.36) * (1.045 - 0.045 * ease((age + 0.39) / 0.09));
  const swing = 1 - Math.max(0, 1 + age / 0.3) ** 3;
  const recoil = 1 - (1 - ease((age - contactHold) / 0.76)) ** 2;
  const gap = age < 0 ? (1 + 2 * pull) * swing : recoil;
  const angle = age < 0 ? (6 + 12 * pull) * swing : 6 * recoil;
  const time = Math.max(0, age) / contactHold;
  const amplitude = (1 - Math.min(time, 1)) ** 2;
  const phase = tau * 6 * time;
  box.style.setProperty("--gap", String(gap));
  box.style.setProperty("--swing", `${angle}deg`);
  box.style.setProperty("--left-jolt", String(amplitude * Math.sin(phase)));
  box.style.setProperty("--right-jolt", String(amplitude * Math.sin(phase + 0.55 * ease(time * 24))));
  box.style.setProperty("--squash", String(age < 0 ? 1 : 0.96 + 0.04 * ease(age / 0.13)));
  box.style.setProperty("--rim", String(age < 0 ? 0 : 1 - ease((age - contactHold) / 0.45)));
  if (age < 0 || age >= contactHold + 1.07) return;
  const contact = origin ?? contactPoint(box);
  impact(c, age, contact, px);
  return contact;
}

export function GameFx({ scene }: { scene: Scene }) {
  const front = useRef<HTMLCanvasElement>(null);
  const rear = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = front.current;
    const box = canvas?.parentElement;
    const c = canvas?.getContext("2d");
    if (!box || !c) return;
    const back = rear.current?.getContext("2d") ?? null;
    const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
    const still = () =>
      motion.matches || (window as Window & { __FX_STILL__?: boolean }).__FX_STILL__ === true;
    let origin: Point | undefined;
    let px = 1;
    let visible = false;
    let frame: number | undefined;
    let paintedStill = false;
    let sized = false;
    let elapsed = 0;
    let last = 0;
    function paint() {
      if (!box || !c || !sized || (still() && paintedStill)) return;
      paintedStill = still();
      clear(c);
      if (scene === "room" && back) shuffle(box, c, back, paintedStill ? 2.7 : elapsed, px);
      if (scene === "split") split(box, c, paintedStill ? 2.7 : elapsed % 4.5, px);
      if (scene === "battle") {
        const age = paintedStill ? 0 : (elapsed % 3) - 1;
        origin = strike(box, c, age, px, paintedStill ? undefined : origin);
      }
    }
    function tick(now: number) {
      if (still()) {
        frame = undefined;
        paint();
        return;
      }
      if (now - last >= 1000 / 30 - 1) {
        elapsed += Math.min(now - last, 80) / 1000;
        last = now;
        paint();
      }
      frame = requestAnimationFrame(tick);
    }
    function sync() {
      if (!sized || !visible || document.hidden || still()) {
        if (frame !== undefined) cancelAnimationFrame(frame);
        frame = undefined;
        if (still()) paint();
      } else if (frame === undefined) {
        last = performance.now();
        frame = requestAnimationFrame(tick);
      }
    }
    const resize = new ResizeObserver(([entry]) => {
      sized = entry.contentRect.width > 0 && entry.contentRect.height > 0;
      if (sized) {
        px = 300 / entry.contentRect.width;
        origin = undefined;
      }
      paintedStill = false;
      const ratio = Math.min(2, window.devicePixelRatio || 1);
      for (const ctx of [c, back]) {
        if (!ctx) continue;
        ctx.canvas.width = Math.round(entry.contentRect.width * ratio);
        ctx.canvas.height = Math.round(entry.contentRect.height * ratio);
      }
      paint();
      sync();
    });
    const viewport = new IntersectionObserver(([entry]) => {
      visible = entry.isIntersecting;
      sync();
    });
    resize.observe(box);
    viewport.observe(box);
    motion.addEventListener("change", sync);
    document.addEventListener("visibilitychange", sync);
    return () => {
      if (frame !== undefined) cancelAnimationFrame(frame);
      resize.disconnect();
      viewport.disconnect();
      motion.removeEventListener("change", sync);
      document.removeEventListener("visibilitychange", sync);
    };
  }, [scene]);
  return (
    <>
      {scene === "room" && <canvas ref={rear} className="game-fx rear" />}
      <canvas ref={front} className="game-fx" />
    </>
  );
}
