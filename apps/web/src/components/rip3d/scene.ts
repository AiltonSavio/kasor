import * as THREE from "three";
import { CAMERA, type Rect, slabTarget, visibleHeight } from "@/lib/rip3d/handover";
import {
  bodyDepth,
  buildSheet,
  curlStrip,
  jag,
  PACK,
  type Sheet,
  TEAR_Y,
  type TearState,
} from "@/lib/rip3d/packShape";
import { type Pose, poseAt } from "@/lib/rip3d/pose";
import type { TimelineState } from "@/lib/rip3d/timeline";

const COLS = 56;
const BODY_ROWS = 44;
const STRIP_ROWS = 4;
/** A slab is this thick for its width (a real one is about a tenth). */
const SLAB_THICKNESS = 0.075;
const SLAB_IN_PACK = 0.78;
const SLAB_CORNER = 0.05;
const MOTES = 44;

export type FrameInput = {
  state: TimelineState;
  /** A clock in ms that keeps running while the pack waits, so the light can pulse. */
  clock: number;
  tear: TearState;
  /** The finger's place over the stage, -1 to 1 from the centre, for a little tilt. */
  pointer: { x: number; y: number };
  /** The Reveal's slab, in pixels. Read each frame, so a resize or a late layout is followed. */
  slabRect: Rect | undefined;
  /** Where the pack rests, in pixels. */
  packCentre: { x: number; y: number };
  /** The pack's width in pixels at rest. */
  packWidth: number;
};

export type FrameOutput = { pose: Pose };

/** Sets one number uniform of a shader material. */
const setUniform = (m: THREE.ShaderMaterial, name: string, value: number) => {
  const u = m.uniforms[name];
  if (u) u.value = value;
};

const clamp01 = (x: number) => Math.min(1, Math.max(0, x));
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

function gradientTexture(size: number, fn: (x: number, y: number) => number): THREE.DataTexture {
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const a = clamp01(fn((x + 0.5) / size, (y + 0.5) / size));
      const i = (y * size + x) * 4;
      data[i] = data[i + 1] = data[i + 2] = 255;
      data[i + 3] = Math.round(a * 255);
    }
  }
  const t = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearFilter;
  t.needsUpdate = true;
  return t;
}

/** The back of a slab: clear plastic, the label's reverse and the Card's back seen through it, in the band's colour. */
function slabBackTexture(accent: string): THREE.CanvasTexture {
  const w = 320;
  const h = Math.round(w * (931 / 640));
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const g = canvas.getContext("2d");
  if (g) {
    const plastic = g.createLinearGradient(0, 0, w, h);
    plastic.addColorStop(0, "#9aa4ad");
    plastic.addColorStop(0.45, "#dfe5ea");
    plastic.addColorStop(1, "#8d97a1");
    g.fillStyle = plastic;
    g.fillRect(0, 0, w, h);
    g.strokeStyle = "rgba(255,255,255,0.7)";
    g.lineWidth = 3;
    g.strokeRect(9, 9, w - 18, h - 18);
    g.strokeStyle = "rgba(60,70,80,0.35)";
    g.lineWidth = 2;
    g.strokeRect(22, 22, w - 44, h - 44);
    // The label's reverse: pale, with faint print showing through.
    g.fillStyle = "rgba(246,246,242,0.95)";
    g.fillRect(28, 28, w - 56, 78);
    g.fillStyle = "rgba(0,0,0,0.12)";
    for (let i = 0; i < 6; i++) g.fillRect(44 + i * 6, 44, 2 + (i % 3), 46);
    g.fillRect(w - 120, 48, 70, 6);
    g.fillRect(w - 150, 64, 100, 6);
    // The Card's back: deep ink with a diamond lattice and a medallion.
    const cx = 44;
    const cy = 128;
    const cw = w - 88;
    const ch = h - cy - 52;
    const back = g.createLinearGradient(0, cy, 0, cy + ch);
    back.addColorStop(0, "#14161c");
    back.addColorStop(1, "#0b0c10");
    g.fillStyle = back;
    g.fillRect(cx, cy, cw, ch);
    g.save();
    g.beginPath();
    g.rect(cx, cy, cw, ch);
    g.clip();
    g.strokeStyle = accent;
    g.globalAlpha = 0.35;
    g.lineWidth = 1.5;
    for (let k = -ch; k < cw + ch; k += 26) {
      g.beginPath();
      g.moveTo(cx + k, cy);
      g.lineTo(cx + k + ch, cy + ch);
      g.moveTo(cx + k + ch, cy);
      g.lineTo(cx + k, cy + ch);
      g.stroke();
    }
    g.restore();
    g.globalAlpha = 1;
    g.strokeStyle = accent;
    g.lineWidth = 4;
    g.strokeRect(cx + 8, cy + 8, cw - 16, ch - 16);
    g.fillStyle = "#101216";
    g.beginPath();
    g.arc(cx + cw / 2, cy + ch / 2, 46, 0, Math.PI * 2);
    g.fill();
    g.stroke();
    g.fillStyle = accent;
    g.beginPath();
    g.moveTo(cx + cw / 2, cy + ch / 2 - 24);
    g.lineTo(cx + cw / 2 + 18, cy + ch / 2);
    g.lineTo(cx + cw / 2, cy + ch / 2 + 24);
    g.lineTo(cx + cw / 2 - 18, cy + ch / 2);
    g.closePath();
    g.fill();
  }
  const t = new THREE.CanvasTexture(canvas);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

function sheetGeometry(sheet: Sheet, mirrored: boolean): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry();
  const positions = new Float32Array(sheet.positions);
  const uvs = new Float32Array(sheet.uvs);
  if (mirrored) for (let i = 0; i < uvs.length; i += 2) uvs[i] = 1 - (uvs[i] ?? 0);
  g.setAttribute("position", new THREE.BufferAttribute(positions, 3));
  g.setAttribute("uv", new THREE.BufferAttribute(uvs, 2));
  const index = new Uint16Array(sheet.indices);
  if (mirrored)
    for (let i = 0; i < index.length; i += 3)
      [index[i + 1], index[i + 2]] = [index[i + 2] ?? 0, index[i + 1] ?? 0];
  g.setIndex(new THREE.BufferAttribute(index, 1));
  g.computeVertexNormals();
  return g;
}

/** The pack and the slab in one small scene: about two dozen draw calls, no post-processing. */
export class RipScene {
  readonly renderer: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  private readonly camera: THREE.PerspectiveCamera;
  private readonly pack = new THREE.Group();
  private readonly accent: THREE.Color;
  private readonly owned: { dispose(): void }[] = [];

  private readonly frontSheet: Sheet;
  private readonly backSheet: Sheet;
  private readonly frontGeom: THREE.BufferGeometry;
  private readonly backGeom: THREE.BufferGeometry;
  private readonly stripSheet: Sheet;
  private readonly stripGeom: THREE.BufferGeometry;
  private readonly stripMesh: THREE.Mesh;
  private readonly innerMaterials: THREE.MeshStandardMaterial[] = [];
  private readonly mouthLight: THREE.PointLight;
  private readonly beam: THREE.ShaderMaterial;
  private readonly mouthGlow: THREE.MeshBasicMaterial;
  private readonly innerGlow: THREE.MeshBasicMaterial;
  private readonly crack: THREE.Mesh;
  private readonly crackMaterial: THREE.MeshBasicMaterial;
  private readonly motes: THREE.Points;
  private readonly moteMaterial: THREE.ShaderMaterial;
  private readonly slabPivot = new THREE.Group();
  private readonly slabBody = new THREE.Group();
  private readonly sheen: THREE.ShaderMaterial;
  private slabAspect = 640 / 931;
  private slabReady = false;
  private lastMouth = -1;
  private width = 1;
  private height = 1;

  constructor(canvas: HTMLCanvasElement, accent: string, packTexture: THREE.Texture) {
    this.accent = new THREE.Color(accent);
    this.renderer = new THREE.WebGLRenderer({
      canvas,
      alpha: true,
      antialias: true,
      powerPreference: "high-performance",
    });
    this.renderer.setClearColor(0x000000, 0);
    this.camera = new THREE.PerspectiveCamera(CAMERA.fov, 1, 0.1, 40);
    this.camera.position.set(0, 0, CAMERA.z);
    this.scene.add(this.camera);
    this.scene.add(this.pack);

    packTexture.colorSpace = THREE.SRGBColorSpace;
    packTexture.anisotropy = Math.min(4, this.renderer.capabilities.getMaxAnisotropy());

    this.scene.add(new THREE.AmbientLight(0xffffff, 0.45));
    const key = new THREE.DirectionalLight(0xffffff, 1.1);
    key.position.set(-2, 3, 4);
    this.scene.add(key);
    this.mouthLight = new THREE.PointLight(this.accent, 0, 0, 1.2);
    this.mouthLight.position.set(0, TEAR_Y + 0.3, 0.55);
    this.pack.add(this.mouthLight);

    // The foil: two sheets with a bulge, lit a little metallic but never dull.
    this.frontSheet = buildSheet({
      vFrom: 0,
      vTo: PACK.tearV,
      cols: COLS,
      rows: BODY_ROWS,
      depth: bodyDepth,
    });
    this.backSheet = buildSheet({
      vFrom: 0,
      vTo: PACK.tearV,
      cols: COLS,
      rows: BODY_ROWS,
      depth: (u, v) => -bodyDepth(u, v),
    });
    this.frontGeom = sheetGeometry(this.frontSheet, false);
    this.backGeom = sheetGeometry(this.backSheet, true);
    this.applyJag(this.frontSheet, this.frontGeom);
    this.applyJag(this.backSheet, this.backGeom);
    const foil = (map: THREE.Texture, tint: number) =>
      new THREE.MeshStandardMaterial({
        map,
        color: tint,
        emissive: 0xffffff,
        emissiveMap: map,
        emissiveIntensity: 0.8,
        metalness: 0.5,
        roughness: 0.4,
        alphaToCoverage: true,
        alphaTest: 0.5,
      });
    const front = new THREE.Mesh(this.frontGeom, foil(packTexture, 0xffffff));
    const back = new THREE.Mesh(this.backGeom, foil(packTexture, 0x6b6b6b));
    const inside = () => {
      const m = new THREE.MeshStandardMaterial({
        map: packTexture,
        alphaTest: 0.5,
        alphaToCoverage: true,
        color: 0x101012,
        emissive: this.accent,
        emissiveIntensity: 0,
        metalness: 0.6,
        roughness: 0.5,
        side: THREE.BackSide,
      });
      this.innerMaterials.push(m);
      return m;
    };
    this.pack.add(
      front,
      back,
      new THREE.Mesh(this.frontGeom, inside()),
      new THREE.Mesh(this.backGeom, inside()),
    );

    // The top seal, torn off as a strip.
    this.stripSheet = buildSheet({ vFrom: PACK.tearV, vTo: 1, cols: COLS, rows: STRIP_ROWS, depth: () => 0 });
    this.stripGeom = sheetGeometry(this.stripSheet, false);
    const stripMaterial = foil(packTexture, 0xffffff);
    stripMaterial.side = THREE.DoubleSide;
    stripMaterial.alphaToCoverage = false;
    stripMaterial.alphaTest = 0.5;
    stripMaterial.transparent = true;
    this.stripMesh = new THREE.Mesh(this.stripGeom, stripMaterial);
    this.stripMesh.frustumCulled = false;
    this.pack.add(this.stripMesh);
    this.writeStrip({ side: "left", progress: 0 }, 0);

    // Light from inside: a crack along the tear, a glow in the mouth, shafts above it and a few slow motes.
    const radial = gradientTexture(64, (x, y) => (1 - Math.hypot(x - 0.5, y - 0.5) * 2) ** 2);
    const vertical = gradientTexture(64, (x, y) => (1 - Math.abs(x - 0.5) * 2) ** 0.8 * y ** 1.4);
    this.owned.push(radial, vertical);
    this.crackMaterial = new THREE.MeshBasicMaterial({
      color: this.accent,
      map: radial,
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      opacity: 0,
    });
    this.crack = new THREE.Mesh(new THREE.PlaneGeometry(1, 0.16), this.crackMaterial);
    this.crack.position.z = 0.03;
    this.pack.add(this.crack);
    this.mouthGlow = new THREE.MeshBasicMaterial({
      color: this.accent,
      map: radial,
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      opacity: 0,
    });
    const mouthPlane = new THREE.Mesh(new THREE.PlaneGeometry(1.7, 1.1), this.mouthGlow);
    mouthPlane.position.set(0, TEAR_Y + 0.12, 0.09);
    this.pack.add(mouthPlane);
    this.innerGlow = new THREE.MeshBasicMaterial({
      color: this.accent,
      map: vertical,
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      opacity: 0,
    });
    const innerPlane = new THREE.Mesh(new THREE.PlaneGeometry(0.9, 0.9), this.innerGlow);
    innerPlane.position.set(0, TEAR_Y - 0.42, 0);
    this.pack.add(innerPlane);

    this.beam = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      uniforms: { uColor: { value: this.accent }, uAlpha: { value: 0 }, uTime: { value: 0 } },
      vertexShader: `varying vec2 vUv; void main(){ vUv = uv; vec3 p = position; p.x *= 1.0 + uv.y * 0.8; gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0); }`,
      fragmentShader: `varying vec2 vUv; uniform vec3 uColor; uniform float uAlpha; uniform float uTime;
        void main(){
          float edge = smoothstep(0.0, 0.4, vUv.x) * (1.0 - smoothstep(0.6, 1.0, vUv.x));
          float fall = pow(1.0 - vUv.y, 1.5);
          float rays = 0.62 + 0.38 * sin(vUv.x * 41.0 + uTime * 0.9) * sin(vUv.x * 17.0 - uTime * 0.6);
          gl_FragColor = vec4(uColor, edge * fall * rays * uAlpha);
        }`,
    });
    const beamGeom = new THREE.PlaneGeometry(1.5, 2.8);
    beamGeom.translate(0, 1.4, 0);
    const beamMesh = new THREE.Mesh(beamGeom, this.beam);
    beamMesh.position.set(0, TEAR_Y - 0.02, 0.0);
    beamMesh.renderOrder = 4;
    this.pack.add(beamMesh);

    const moteGeom = new THREE.BufferGeometry();
    const seeds = new Float32Array(MOTES * 4);
    for (let i = 0; i < MOTES; i++) {
      seeds[i * 4] = (i * 0.6180339) % 1;
      seeds[i * 4 + 1] = (i * 0.7548776) % 1;
      seeds[i * 4 + 2] = (i * 0.5698402) % 1;
      seeds[i * 4 + 3] = 0.02 + ((i * 0.3247179) % 1) * 0.035;
    }
    moteGeom.setAttribute("position", new THREE.BufferAttribute(new Float32Array(MOTES * 3), 3));
    moteGeom.setAttribute("seed", new THREE.BufferAttribute(seeds, 4));
    this.moteMaterial = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      uniforms: { uColor: { value: this.accent }, uAlpha: { value: 0 }, uPx: { value: 1 } },
      vertexShader: `attribute vec4 seed; varying float vA; uniform float uPx; uniform float uAlpha;
        void main(){
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          gl_Position = projectionMatrix * mv;
          gl_PointSize = seed.w * uPx / -mv.z;
          vA = uAlpha;
        }`,
      fragmentShader: `varying float vA; uniform vec3 uColor;
        void main(){ float d = length(gl_PointCoord - 0.5) * 2.0; gl_FragColor = vec4(uColor, pow(1.0 - clamp(d, 0.0, 1.0), 2.0) * vA); }`,
    });
    this.motes = new THREE.Points(moteGeom, this.moteMaterial);
    this.motes.frustumCulled = false;
    this.pack.add(this.motes);

    // The slab: a clear case with a rounded outline, the Card's own image on the front, a dark back, glass edges.
    this.sheen = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      uniforms: {
        uSweep: { value: 1 },
        uAlpha: { value: 0 },
        uColor: { value: new THREE.Color(0xffffff).lerp(this.accent, 0.25) },
      },
      vertexShader:
        "varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }",
      fragmentShader: `varying vec2 vUv; uniform float uSweep; uniform float uAlpha; uniform vec3 uColor;
        void main(){
          float d = vUv.x * 0.8 + vUv.y * 0.6;
          float c = mix(-0.25, 1.45, uSweep);
          float band = exp(-pow((d - c) / 0.085, 2.0)) + 0.45 * exp(-pow((d - c + 0.2) / 0.022, 2.0));
          gl_FragColor = vec4(uColor, clamp(band, 0.0, 1.0) * uAlpha);
        }`,
    });
    this.slabPivot.add(this.slabBody);
    this.slabPivot.visible = false;
    this.scene.add(this.slabPivot);
  }

  /** Gives the slab its face. The slab's shape follows the image's own proportions. */
  setCardTexture(texture: THREE.Texture, width: number, height: number): void {
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.anisotropy = Math.min(4, this.renderer.capabilities.getMaxAnisotropy());
    this.owned.push(texture);
    this.slabAspect = width / height;
    const h = 1 / this.slabAspect;
    const shapeOf = (inset: number) => {
      const w = 1 - inset * 2;
      const hh = h - inset * 2;
      const r = SLAB_CORNER - inset;
      const s = new THREE.Shape();
      s.moveTo(-w / 2 + r, -hh / 2);
      s.lineTo(w / 2 - r, -hh / 2);
      s.absarc(w / 2 - r, -hh / 2 + r, r, -Math.PI / 2, 0, false);
      s.lineTo(w / 2, hh / 2 - r);
      s.absarc(w / 2 - r, hh / 2 - r, r, 0, Math.PI / 2, false);
      s.lineTo(-w / 2 + r, hh / 2);
      s.absarc(-w / 2 + r, hh / 2 - r, r, Math.PI / 2, Math.PI, false);
      s.lineTo(-w / 2, -hh / 2 + r);
      s.absarc(-w / 2 + r, -hh / 2 + r, r, Math.PI, Math.PI * 1.5, false);
      return s;
    };
    const faceGeometry = (flip: boolean) => {
      const g = new THREE.ShapeGeometry(shapeOf(0), 10);
      const uv = g.attributes.uv as THREE.BufferAttribute;
      const pos = g.attributes.position as THREE.BufferAttribute;
      for (let i = 0; i < uv.count; i++) {
        const u = pos.getX(i) + 0.5;
        uv.setXY(i, flip ? 1 - u : u, pos.getY(i) / h + 0.5);
      }
      if (flip) {
        const idx = g.index as THREE.BufferAttribute;
        for (let i = 0; i < idx.count; i += 3) {
          const b = idx.getX(i + 1);
          idx.setX(i + 1, idx.getX(i + 2));
          idx.setX(i + 2, b);
        }
      }
      this.owned.push(g);
      return g;
    };
    const frontMaterial = new THREE.MeshBasicMaterial({
      map: texture,
      alphaToCoverage: true,
      alphaTest: 0.5,
    });
    const backTexture = slabBackTexture(`#${this.accent.getHexString()}`);
    this.owned.push(frontMaterial, backTexture);
    const backMaterial = new THREE.MeshBasicMaterial({ map: backTexture });
    const edgeMaterial = new THREE.MeshStandardMaterial({
      color: 0xdfe6ea,
      emissive: this.accent,
      emissiveIntensity: 0.18,
      metalness: 0.55,
      roughness: 0.22,
    });
    this.owned.push(backMaterial, edgeMaterial);
    const frontMesh = new THREE.Mesh(faceGeometry(false), frontMaterial);
    frontMesh.position.z = SLAB_THICKNESS / 2;
    const backMesh = new THREE.Mesh(faceGeometry(true), backMaterial);
    backMesh.position.z = -SLAB_THICKNESS / 2;
    const edgeGeometry = new THREE.ExtrudeGeometry(shapeOf(0), {
      depth: SLAB_THICKNESS - 0.004,
      bevelEnabled: false,
      curveSegments: 10,
    });
    edgeGeometry.translate(0, 0, -SLAB_THICKNESS / 2 + 0.002);
    this.owned.push(edgeGeometry);
    const edgeMesh = new THREE.Mesh(edgeGeometry, edgeMaterial);
    const sheenGeometry = faceGeometry(false);
    const sheenMesh = new THREE.Mesh(sheenGeometry, this.sheen);
    sheenMesh.position.z = SLAB_THICKNESS / 2 + 0.002;
    sheenMesh.renderOrder = 5;
    this.slabBody.add(frontMesh, backMesh, edgeMesh, sheenMesh);
    this.slabReady = true;
  }

  get hasSlab(): boolean {
    return this.slabReady;
  }

  resize(width: number, height: number, pixelRatio: number): void {
    this.width = width;
    this.height = height;
    this.renderer.setPixelRatio(Math.min(pixelRatio, 2));
    this.renderer.setSize(width, height, false);
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    setUniform(
      this.moteMaterial,
      "uPx",
      (height * Math.min(pixelRatio, 2)) / (2 * Math.tan((CAMERA.fov * Math.PI) / 360)),
    );
  }

  private applyJag(sheet: Sheet, geometry: THREE.BufferGeometry): void {
    const pos = geometry.attributes.position as THREE.BufferAttribute;
    for (let r = 0; r <= sheet.rows; r++) {
      const w = r === sheet.rows ? 1 : r === sheet.rows - 1 ? 0.35 : 0;
      if (w === 0) continue;
      for (let c = 0; c <= sheet.cols; c++) {
        const i = r * (sheet.cols + 1) + c;
        pos.setY(i, (sheet.positions[i * 3 + 1] ?? 0) + jag(c / sheet.cols) * w);
      }
    }
    pos.needsUpdate = true;
  }

  private writeStrip(tear: TearState, detach: number): void {
    const out = curlStrip(this.stripSheet, tear, detach);
    // The strip's lowest row carries the same teeth as the body's top edge.
    for (let c = 0; c <= COLS; c++) {
      out[c * 3 + 1] = (out[c * 3 + 1] ?? 0) + (tear.progress < 1 || detach === 0 ? jag(c / COLS) : 0);
    }
    const pos = this.stripGeom.attributes.position as THREE.BufferAttribute;
    (pos.array as Float32Array).set(out);
    pos.needsUpdate = true;
  }

  /** The mouth opens: the top of the two foil sheets parts, the middle stays. */
  private openMouth(mouth: number): void {
    if (Math.abs(mouth - this.lastMouth) < 0.0005) return;
    this.lastMouth = mouth;
    const apply = (sheet: Sheet, geometry: THREE.BufferGeometry, sign: number) => {
      const pos = geometry.attributes.position as THREE.BufferAttribute;
      for (let r = 0; r <= sheet.rows; r++) {
        const v = sheet.vFrom + ((sheet.vTo - sheet.vFrom) * r) / sheet.rows;
        const w = clamp01((v - 0.6) / (PACK.tearV - 0.6)) ** 1.5;
        if (w === 0) continue;
        for (let c = 0; c <= sheet.cols; c++) {
          const i = r * (sheet.cols + 1) + c;
          const u = c / sheet.cols;
          const lens = clamp01(1 - Math.abs(2 * u - 1) ** 3);
          const base = sheet.positions;
          pos.setZ(i, (base[i * 3 + 2] ?? 0) + sign * mouth * 0.095 * w * lens);
          pos.setX(i, (base[i * 3] ?? 0) * (1 - 0.06 * mouth * w));
        }
      }
      pos.needsUpdate = true;
      geometry.computeVertexNormals();
    };
    apply(this.frontSheet, this.frontGeom, 1);
    apply(this.backSheet, this.backGeom, -1);
    // The torn edge's teeth sit on the top row, so put them back after the sheets moved.
    this.applyJag(this.frontSheet, this.frontGeom);
    this.applyJag(this.backSheet, this.backGeom);
  }

  frame(input: FrameInput): FrameOutput {
    const { state, clock } = input;
    const pose = poseAt(state, clock);
    const unit = visibleHeight() / this.height;
    const s = input.packWidth * unit;
    const cx = (input.packCentre.x - this.width / 2) * unit;
    const cy = (this.height / 2 - input.packCentre.y) * unit;
    const pulse = 0.5 + 0.5 * Math.sin(clock / 260);

    // The pack: lifts and tilts toward the viewer, follows the finger a little, then sinks away beneath the slab.
    const tear = input.tear;
    const tearing = state.phase === "tear" ? tear.progress : 0;
    const idle = Math.sin(clock / 700) * 0.012 * (1 - pose.sink);
    this.pack.position.set(
      cx + input.pointer.x * 0.03 * s,
      cy + (0.07 * pose.lift + idle) * s - pose.sink * 2.7 * s,
      (0.45 * pose.lift - pose.sink * 1.6) * s,
    );
    this.pack.rotation.set(
      0.3 * pose.lift + 0.1 * pose.mouth - 0.36 * pose.sink - input.pointer.y * 0.1,
      input.pointer.x * 0.18 + (tear.side === "left" ? -1 : 1) * 0.1 * tearing * pose.lift,
      (tear.side === "left" ? 1 : -1) * 0.05 * tearing * Math.sin(clock / 60) * 0.3,
    );
    this.pack.scale.setScalar(s * (1 + 0.04 * pose.lift) * (1 - 0.2 * pose.sink));
    this.pack.visible = pose.sink < 1;
    this.pack.updateMatrixWorld(true);

    // The torn strip and the opened mouth.
    const open = state.phase === "open";
    const detach = open
      ? clamp01(state.t / 560)
      : tear.progress >= 1 && state.phase !== "tear" && state.phase !== "ready"
        ? 1
        : 0;
    this.writeStrip(tear, detach);
    this.stripMesh.visible = detach < 1 && tear.progress > 0;
    (this.stripMesh.material as THREE.MeshStandardMaterial).opacity = 1 - clamp01((detach - 0.45) / 0.55);
    this.openMouth(pose.mouth);

    // Light from inside, in the band's colour; no white.
    const lightLevel = clamp01(tear.progress) * 0.5 + pose.mouth * 0.5;
    this.mouthLight.intensity = 2.6 * pose.beam + 0.6 * lightLevel * (1 - pose.sink);
    for (const m of this.innerMaterials) m.emissiveIntensity = 0.1 + 0.6 * pose.mouth * (0.8 + 0.2 * pulse);
    this.innerGlow.opacity = 0.9 * pose.mouth * (0.75 + 0.25 * pulse);
    this.mouthGlow.opacity = 0.55 * pose.beam * (0.8 + 0.2 * pulse);
    setUniform(this.beam, "uAlpha", 0.75 * pose.beam);
    setUniform(this.beam, "uTime", clock / 1000);
    this.crack.scale.x = Math.max(0.0001, tear.progress);
    this.crack.position.x = tear.side === "left" ? -0.5 + tear.progress / 2 : 0.5 - tear.progress / 2;
    this.crack.position.y = TEAR_Y;
    this.crackMaterial.opacity =
      pose.mouth < 1 ? 0.9 * smoothstep01(tear.progress * 3) * (1 - pose.mouth * 0.6) : 0;
    this.updateMotes(clock, pose);

    this.placeSlab(input, pose);
    this.renderer.render(this.scene, this.camera);
    return { pose };
  }

  private updateMotes(clock: number, pose: Pose): void {
    const pos = this.motes.geometry.attributes.position as THREE.BufferAttribute;
    const seed = this.motes.geometry.attributes.seed as THREE.BufferAttribute;
    for (let i = 0; i < MOTES; i++) {
      const life = (clock * 0.00022 * (0.6 + seed.getY(i)) + seed.getX(i)) % 1;
      pos.setXYZ(
        i,
        (seed.getZ(i) - 0.5) * 0.7 * (0.4 + life) + Math.sin(clock / 900 + i) * 0.03,
        TEAR_Y + 0.05 + life * 1.5,
        (seed.getY(i) - 0.5) * 0.1,
      );
    }
    pos.needsUpdate = true;
    setUniform(this.moteMaterial, "uAlpha", 0.7 * pose.beam * pose.mouth);
  }

  private placeSlab(input: FrameInput, pose: Pose): void {
    const { state } = input;
    const show =
      this.slabReady && (state.phase === "rise" || state.phase === "turn" || state.phase === "done");
    this.slabPivot.visible = show;
    if (!show) return;
    const rect = input.slabRect ?? {
      left: this.width / 2 - 120,
      top: this.height * 0.1,
      width: 240,
      height: 240 / this.slabAspect,
    };
    const target = slabTarget(rect, { width: this.width, height: this.height });
    const h = 1 / this.slabAspect;

    // Inside the pack: face to the pack's back, a little narrower than the foil, rising out of the mouth.
    const y0 = TEAR_Y - 0.09 - (SLAB_IN_PACK * h) / 2;
    const y1 = TEAR_Y + (SLAB_IN_PACK * h) / 2 + 0.1;
    const local = new THREE.Vector3(0, lerp(y0, y1, pose.slabRise), 0);
    const packPos = this.pack.localToWorld(local);
    const packScale = this.pack.scale.x;
    const turned = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI);
    const inPackQuat = this.pack.quaternion.clone().multiply(turned);
    const finalQuat = new THREE.Quaternion().setFromEuler(
      new THREE.Euler(pose.slabDip, Math.PI * (1 - pose.slabTurn), 0),
    );
    const b = pose.slabBlend;
    const quat = inPackQuat
      .clone()
      .slerp(new THREE.Quaternion().setFromEuler(new THREE.Euler(0, Math.PI, 0)), b);
    this.slabPivot.quaternion.copy(b >= 1 ? finalQuat : quat);
    const wIn = SLAB_IN_PACK * packScale;
    const width = lerp(wIn, target.width, b);
    const heightScale = lerp(wIn, target.height / h, b);
    this.slabPivot.scale.set(width, heightScale, width);
    this.slabPivot.position.set(
      lerp(packPos.x, target.x, b),
      lerp(packPos.y, target.y, b),
      lerp(packPos.z, -(SLAB_THICKNESS / 2) * target.width, b),
    );
    setUniform(this.sheen, "uSweep", pose.sweep);
    setUniform(this.sheen, "uAlpha", pose.sheen);
  }

  dispose(): void {
    this.scene.traverse((o) => {
      const mesh = o as THREE.Mesh;
      mesh.geometry?.dispose();
      const m = mesh.material as THREE.Material | THREE.Material[] | undefined;
      for (const mat of Array.isArray(m) ? m : m ? [m] : []) {
        for (const value of Object.values(mat)) if (value instanceof THREE.Texture) value.dispose();
        mat.dispose();
      }
    });
    for (const o of this.owned) o.dispose();
    this.renderer.dispose();
    this.renderer.forceContextLoss();
  }
}

const smoothstep01 = (x: number) => {
  const k = clamp01(x);
  return k * k * (3 - 2 * k);
};

/** Loads an image as a texture; rejects when it cannot be read, so the caller falls back instead of waiting. */
export function loadTexture(src: string): Promise<{ texture: THREE.Texture; width: number; height: number }> {
  return new Promise((resolve, reject) => {
    new THREE.TextureLoader().setCrossOrigin("anonymous").load(
      src,
      (texture) => {
        const image = texture.image as { width: number; height: number };
        resolve({ texture, width: image.width, height: image.height });
      },
      undefined,
      () => reject(new Error(`texture ${src} could not be loaded`)),
    );
  });
}
