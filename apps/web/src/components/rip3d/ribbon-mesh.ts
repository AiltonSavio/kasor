import * as THREE from "three";
import { CAMERA, type Rect } from "@/lib/rip3d/handover";
import { type RibbonMotion, ribbonOnScreen, ribbonSamples } from "@/lib/rip3d/ribbon";
import { tickerText } from "@/lib/ticker";

const SEGMENTS = 120;
/** How far behind the slab's front plane the flat ribbon sits, and the scale that keeps it on the same pixels. */
const BEHIND = 0.03;

const clamp01 = (x: number) => Math.min(1, Math.max(0, x));
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

/** The Reveal's amber band with the prices on it, as a texture laid along the band's length. */
function ribbonTexture(): THREE.CanvasTexture {
  const samples = ribbonSamples(200);
  let length = 0;
  for (let i = 1; i < samples.length; i++) {
    length += Math.hypot(
      (samples[i]?.x ?? 0) - (samples[i - 1]?.x ?? 0),
      (samples[i]?.y ?? 0) - (samples[i - 1]?.y ?? 0),
    );
  }
  const pxPerUnit = 3.2;
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(length * pxPerUnit);
  canvas.height = Math.round(30 * pxPerUnit);
  const g = canvas.getContext("2d");
  if (g) {
    const css = getComputedStyle(document.documentElement);
    g.fillStyle = css.getPropertyValue("--amber").trim() || "#fdb52a";
    g.fillRect(0, 0, canvas.width, canvas.height);
    g.fillStyle = css.getPropertyValue("--on-accent").trim() || "#1c1c1c";
    g.font = `800 ${13 * pxPerUnit}px ${getComputedStyle(document.body).fontFamily}`;
    g.textBaseline = "middle";
    g.fillText(tickerText(), 30 * pxPerUnit, canvas.height / 2 + 1);
  }
  const t = new THREE.CanvasTexture(canvas);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

/**
 * The ticker ribbon as a band in the scene: coiled round the pack while the light builds, then laid flat exactly where the
 * Reveal screen draws its own ribbon, behind the slab, so the hand-over carries it.
 */
export class RibbonMesh {
  readonly mesh: THREE.Mesh;
  private readonly geometry = new THREE.BufferGeometry();
  private readonly material: THREE.MeshBasicMaterial;
  private readonly texture = ribbonTexture();
  private readonly positions = new Float32Array((SEGMENTS + 1) * 2 * 3);

  constructor() {
    const uv = new Float32Array((SEGMENTS + 1) * 2 * 2);
    const index: number[] = [];
    for (let i = 0; i <= SEGMENTS; i++) {
      uv.set([i / SEGMENTS, 0, i / SEGMENTS, 1], i * 4);
      if (i < SEGMENTS) {
        const a = i * 2;
        index.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
      }
    }
    this.geometry.setAttribute("position", new THREE.BufferAttribute(this.positions, 3));
    this.geometry.setAttribute("uv", new THREE.BufferAttribute(uv, 2));
    this.geometry.setIndex(index);
    this.material = new THREE.MeshBasicMaterial({
      map: this.texture,
      side: THREE.DoubleSide,
      transparent: true,
    });
    this.mesh = new THREE.Mesh(this.geometry, this.material);
    this.mesh.frustumCulled = false;
    this.mesh.visible = false;
  }

  /**
   * `centre` is where the pack is; `target` is the Reveal's ribbon (its svg's box in pixels) when known; `view` is the
   * window in pixels. The coil turns by `spin`; `brightness` lifts the amber as the light builds.
   */
  update(o: {
    motion: RibbonMotion;
    spin: number;
    centre: THREE.Vector3;
    target: Rect | undefined;
    view: { width: number; height: number };
    brightness: number;
  }): void {
    const { motion, spin, centre, view } = o;
    this.mesh.visible = motion.alpha > 0.002;
    if (!this.mesh.visible) return;
    const unit = (2 * CAMERA.z * Math.tan((CAMERA.fov * Math.PI) / 360)) / view.height;
    const flat = clamp01(motion.flat);
    const fallback: Rect = {
      left: view.width * -0.03,
      top: view.height * 0.04,
      width: view.width * 1.1,
      height: 0,
    };
    const target = o.target ?? fallback;
    const { points, halfWidth } = ribbonOnScreen(target, SEGMENTS);
    const hwFlat = halfWidth * unit;
    const hwCoil = 0.13;
    const turn = motion.turns * Math.PI * 2;
    const span = 2.1;
    const squash = lerp(1, (CAMERA.z + BEHIND) / CAMERA.z, flat);
    const out = this.positions;
    for (let i = 0; i <= SEGMENTS; i++) {
      const u = i / SEGMENTS;
      // The coil: a belt round the pack, climbing as it goes.
      const theta = spin + u * turn;
      const cx = centre.x + Math.cos(theta) * motion.radius;
      const cy = centre.y + (u - 0.5) * span * lerp(1.5, 1, clamp01(motion.alpha));
      const cz = centre.z + Math.sin(theta) * motion.radius - 2.2 * motion.behind;
      // The flat band: the Reveal's path, in the plane the slab's front rests on.
      const p = points[i];
      const fx = ((p?.x ?? 0) - view.width / 2) * unit;
      const fy = (view.height / 2 - (p?.y ?? 0)) * unit;
      const tx = p?.tx ?? 1;
      const ty = -(p?.ty ?? 0);
      const wx = -ty;
      const wy = tx;
      const x = lerp(cx, fx * squash, flat);
      const y = lerp(cy, fy * squash, flat);
      const z = lerp(cz, -BEHIND, flat);
      const hw = lerp(hwCoil, hwFlat, flat);
      const vx = lerp(0, wx, flat);
      const vy = lerp(1, wy, flat);
      const norm = Math.hypot(vx, vy) || 1;
      const ox = (vx / norm) * hw * squash;
      const oy = (vy / norm) * hw * squash;
      out.set([x - ox, y - oy, z, x + ox, y + oy, z], i * 6);
    }
    (this.geometry.getAttribute("position") as THREE.BufferAttribute).needsUpdate = true;
    this.material.opacity = clamp01(motion.alpha);
    this.material.color.setScalar(o.brightness);
  }

  dispose(): void {
    this.geometry.dispose();
    this.material.dispose();
    this.texture.dispose();
  }
}
