import * as THREE from "three";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import { burstAt } from "@/lib/rip3d/burst";
import { flipMotion } from "@/lib/rip3d/flip";
import { CAMERA, type Rect, slabTarget } from "@/lib/rip3d/handover";
import { foilGlint, idleMotion } from "@/lib/rip3d/idle";
import {
  buildGrid,
  type Grid,
  POUCH,
  type PouchState,
  pouchVertex,
  recoilAt,
  restState,
  type Side,
  stripFall,
  stripPositions,
  TEAR_Y,
  writeSheet,
} from "@/lib/rip3d/pouch";
import { PACK_REST } from "@/lib/rip3d/stage";
import {
  beginDrag,
  dragTo,
  idleTear,
  letGo,
  sideOfSwipe,
  stepTear,
  type TearControl,
  tap,
} from "@/lib/rip3d/tear-control";
import {
  canStartTear,
  type TearLineState,
  tearLineHint,
  tearLineOpacity,
  tearLineState,
} from "@/lib/rip3d/tear-line";
import {
  advanceAfterTear,
  BURST_MS,
  exposureAt,
  FIRST_DETAIL_MS,
  HOLD_AT_MS,
  NEAREST_MS,
  type Phase,
  phaseAt,
  scheduleFor,
} from "@/lib/rip3d/timeline";
import { windingAt } from "@/lib/rip3d/winding";
import { FoilBurst } from "./foil-burst";
import { foilMaterial } from "./pack-mesh";
import { RibbonMesh } from "./ribbon-mesh";

export interface RipTextures {
  packFront: THREE.Texture;
  /** The pack has no back art of its own: pass the front again and it is darkened. */
  packBack: THREE.Texture;
}

export interface RipSceneOptions {
  renderer: THREE.WebGLRenderer;
  width: number;
  height: number;
  textures: RipTextures;
  /** The pack's band colour: the glow behind it, the light inside it, the back of the slab. */
  accent: string;
  /** Where the Reveal draws its slab, in pixels; read every frame. The slab turns onto exactly that place. */
  getSlabRect?: () => Rect | undefined;
  getTickerText?: () => string;
  font?: string;
  onPhase?: (phase: Phase) => void;
  /** The dotted line across the seal changed state (hidden, shown, gone). */
  onTearLine?: (state: TearLineState) => void;
  /**
   * Leave the warm-up draw to `warmUp()`. Building the scene and warming it in one go is one long frame on a phone (about
   * 0.75 to 1.1 s on a Seeker); a caller that builds, lets a frame pass, and then warms keeps each piece short.
   */
  deferWarm?: boolean;
}

const CAMERA_Z = CAMERA.z;
const FOV = CAMERA.fov;
/** A slab is this thick for its width (a real PSA case is about a tenth). */
const SLAB_THICKNESS = 0.09;
const SLAB_CORNER = 0.05;
const ART_Z = 0.03;
const PACK_SCALE = PACK_REST.scale;
const PACK_Y = PACK_REST.y;
const MAX_FRAME_S = 0.25;
const MOTES = 26;
const COLS = 28;
const ROWS = 44;
const STRIP_COLS = 56;
const STRIP_ROWS = 4;
/**
 * The dotted line's strip: just under the torn edge's teeth, this tall (scene units, room for its chevron), and across the
 * foil only (the art is opaque from u 0.11 to 0.88).
 */
const LINE_V = POUCH.tearV - 0.03 / POUCH.height;
const LINE_HALF_V = 0.028 / POUCH.height;
const LINE_SPAN = 0.72;
const LINE_SEGMENTS = COLS;
const LINE_LIFT = 0.006;

/** Sets one number uniform of a shader material. */
const setUniform = (m: THREE.ShaderMaterial, name: string, value: number) => {
  const u = m.uniforms[name];
  if (u) u.value = value;
};

const clamp01 = (x: number) => Math.min(1, Math.max(0, x));
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const smooth = (a: number, b: number, x: number) => {
  const k = clamp01((x - a) / (b - a));
  return k * k * (3 - 2 * k);
};
const easeInOut = (t: number) => {
  const k = clamp01(t);
  return k < 0.5 ? 4 * k * k * k : 1 - (-2 * k + 2) ** 3 / 2;
};

function glowTexture(ring: boolean): THREE.DataTexture {
  const size = 128;
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const d = Math.hypot(x - size / 2 + 0.5, y - size / 2 + 0.5) / (size / 2);
      const alpha = ring ? smooth(0.55, 0.82, d) * (1 - smooth(0.84, 1, d)) : (1 - clamp01(d)) ** 2.2;
      const i = (y * size + x) * 4;
      data[i] = data[i + 1] = data[i + 2] = 255;
      data[i + 3] = Math.round(alpha * 255);
    }
  }
  const texture = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearFilter;
  texture.needsUpdate = true;
  return texture;
}

/**
 * One deformable sheet of the pouch: a grid whose vertices are rewritten every frame. It has a normal attribute from the start
 * (filled in each frame): a lit material compiled for a geometry without normals is compiled flat-shaded, which has no `vNormal`
 * for the rim shading below, and fails to compile (the warm-up render reached it before the first frame's normals).
 */
export function sheetMesh(
  grid: Grid,
  material: THREE.Material,
): { mesh: THREE.Mesh; positions: Float32Array } {
  const geometry = new THREE.BufferGeometry();
  const n = (grid.cols + 1) * (grid.rows + 1);
  const positions = new Float32Array(n * 3);
  const attribute = new THREE.BufferAttribute(positions, 3);
  attribute.setUsage(THREE.DynamicDrawUsage);
  geometry.setAttribute("position", attribute);
  geometry.setAttribute("uv", new THREE.BufferAttribute(grid.uvs, 2));
  const normals = new THREE.BufferAttribute(new Float32Array(n * 3), 3);
  normals.setUsage(THREE.DynamicDrawUsage);
  geometry.setAttribute("normal", normals);
  geometry.setIndex(new THREE.BufferAttribute(grid.indices, 1));
  const mesh = new THREE.Mesh(geometry, material);
  mesh.frustumCulled = false;
  return { mesh, positions };
}

/**
 * The torn pack flies back and bursts. The slab rises back first. The ticker circles the slab and finishes above its face.
 */
export class RipScene {
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  private readonly camera: THREE.PerspectiveCamera;
  private readonly onPhase: (phase: Phase) => void;
  private readonly getSlabRect: () => Rect | undefined;
  private readonly ribbon: RibbonMesh;
  private readonly getTickerText: () => string;
  private readonly fragments: FoilBurst;
  private readonly impactGlow: THREE.Sprite;
  private readonly accent: THREE.Color;

  private readonly backdrop: THREE.ShaderMaterial;
  private readonly backdropMesh: THREE.Mesh;
  private readonly pack = new THREE.Group();
  private readonly front: { mesh: THREE.Mesh; positions: Float32Array };
  private readonly back: { mesh: THREE.Mesh; positions: Float32Array };
  private readonly strip: { mesh: THREE.Mesh; positions: Float32Array };
  private readonly frontGrid: Grid;
  private readonly backGrid: Grid;
  private readonly packMaterials: THREE.MeshStandardMaterial[] = [];
  private readonly stripMaterial: THREE.MeshStandardMaterial;
  private readonly motes: THREE.Points;
  private readonly moteMaterial: THREE.ShaderMaterial;
  private readonly card = new THREE.Group();
  private readonly environment: THREE.Texture;
  private readonly glass: THREE.MeshStandardMaterial;
  private readonly raycaster = new THREE.Raycaster();
  private readonly tearLine: { mesh: THREE.Mesh; positions: Float32Array; material: THREE.ShaderMaterial };
  private readonly onTearLine: (state: TearLineState) => void;
  private lineState: TearLineState = "dimmed";
  private lineOpacity = 0;
  private readonly glint = { at: { value: -1 }, strength: { value: 0 } };
  private foilMaps: THREE.Texture[] = [];

  private readonly cardGlow: THREE.Sprite;
  private sheen?: THREE.ShaderMaterial;
  private backSheet?: THREE.Mesh;
  private readonly edgeLight: THREE.PointLight;
  private impact: { position: THREE.Vector3; scale: number } | undefined;
  private exposureView = { white: 0, x: 0, y: 0, inner: 0, outer: 0, tint: "255,250,240" };
  private glowTint = "255,250,240";
  private phases = scheduleFor(0);
  private cardBuilt = false;
  private cardAspect = 0.6875;
  private holding = false;
  private viewWidth = 1;
  private viewHeight = 1;
  private lastMs: number | null = null;
  /**
   * Makes the first real frame of every part of the sequence as cheap as any other: compiles every program, uploads every
   * texture and buffer, by drawing everything once into a one-pixel corner. Called before the tear, and again when the Card's
   * slab has been built (never inside the sequence). Nothing is created in the frame loop after this.
   */
  private warm(): void {
    const startedAt = performance.now();
    const parts: THREE.Object3D[] = [
      this.fragments.group,
      this.card,
      this.ribbon.group,
      this.cardGlow,
      this.pack,
    ];
    const was = parts.map((o) => o.visible);
    const glassWas = this.glass.visible;
    for (const o of parts) o.visible = true;
    this.glass.visible = true;
    const r = this.renderer;
    const scissor = r.getScissorTest();
    r.setScissorTest(true);
    r.setScissor(0, 0, 1, 1);
    r.render(this.scene, this.camera);
    r.setScissorTest(scissor);
    parts.forEach((o, i) => {
      o.visible = was[i] ?? false;
    });
    this.glass.visible = glassWas;
    this.warmMs = performance.now() - startedAt;
  }

  /** How long the last warm-up draw took, for the profile of the opening screen. */
  warmMs = 0;

  /** The scene's own clock: it advances a little at a time while rendering. */
  private timeMs = 0;
  private seconds = 0;
  private rippedAtMs: number | null = null;
  private playedMs = 0;
  private skipRequested = false;
  private phase: Phase = "idle";
  private tear: TearControl = idleTear();
  private finger: { u: number; v: number; press: number } | undefined;
  private fingerPress = 0;
  private tilt = { x: 0, y: 0, targetX: 0, targetY: 0 };
  /**
   * The pack can be torn: its payment is confirmed. Until then the dotted line is dimmed and nothing tears it: a tap or a whole
   * swipe is remembered (`queued`) and a swipe still under the finger is held (`heldSwipe`); both act the moment it can be torn.
   * Skip and the keyboard's Escape do nothing until then.
   */
  private tearable = true;
  private queued: "tap" | undefined;
  private heldSwipe: Side | undefined;
  /** Brings the waiting pack's movement in from rest once it is on screen (0 to 1). */
  private awake = 0;
  private awakening = false;
  private calm = 0;

  constructor(options: RipSceneOptions) {
    this.renderer = options.renderer;
    this.onPhase = options.onPhase ?? (() => {});
    this.onTearLine = options.onTearLine ?? (() => {});
    this.getSlabRect = options.getSlabRect ?? (() => undefined);
    const accent = new THREE.Color(options.accent);
    this.accent = accent;
    const warm = accent.clone().lerp(new THREE.Color(0xffffff), 0.78);
    this.glowTint = `${Math.round(warm.r * 255)},${Math.round(warm.g * 255)},${Math.round(warm.b * 255)}`;
    const { textures } = options;
    for (const texture of Object.values(textures)) texture.colorSpace = THREE.SRGBColorSpace;

    this.camera = new THREE.PerspectiveCamera(FOV, 1, 0.1, 120);
    this.camera.position.set(0, 0, CAMERA_Z);
    this.renderer.autoClear = false;
    this.renderer.setClearColor(0x000000, 0);
    // A soft studio to reflect: the foil's highlights move as the pack tilts, the case's edges catch light.
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    this.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    pmrem.dispose();

    this.scene.add(new THREE.AmbientLight(0xffffff, 0.5));
    const key = new THREE.DirectionalLight(0xffffff, 1.7);
    key.position.set(-1.6, 2.6, 4);
    this.scene.add(key);
    const rim = new THREE.DirectionalLight(accent, 1.2);
    rim.position.set(2.6, -1, 1.5);
    this.scene.add(rim);

    // Backdrop: the dark ground and the pack's soft coloured glow behind it, the carousel's own gradient.
    this.backdrop = new THREE.ShaderMaterial({
      uniforms: {
        glow: { value: accent },
        centre: { value: new THREE.Vector2(0.5, 0.5) },
        radius: { value: 0.5 },
        aspect: { value: 0.46 },
        swell: { value: 1 },
        fade: { value: 1 },
        brightness: { value: 1 },
      },
      vertexShader: `varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
      fragmentShader: `uniform vec3 glow; uniform vec2 centre; uniform float radius; uniform float aspect; uniform float swell; uniform float fade; uniform float brightness; varying vec2 vUv;
        void main() {
          vec2 p = (vUv - centre) * vec2(aspect, 1.0);
          float d = length(p) / radius;
          float a = d < 0.55 ? mix(0.5, 0.16, d / 0.55) : mix(0.16, 0.0, clamp((d - 0.55) / 0.45, 0.0, 1.0));
          gl_FragColor = vec4(glow, min(1.0, a * swell) * fade * brightness);
          #include <colorspace_fragment>
        }`,
      depthWrite: false,
      transparent: true,
    });
    this.backdropMesh = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), this.backdrop);
    this.backdropMesh.position.z = -8;
    this.backdropMesh.renderOrder = -10;
    this.scene.add(this.backdropMesh);

    // The pouch: two foil sheets whose vertices move every frame, and the sealed strip above the tear line.
    this.frontGrid = buildGrid(COLS, ROWS, 0, POUCH.tearV, false);
    this.backGrid = buildGrid(COLS, ROWS, 0, POUCH.tearV, true);
    const frontMaterial = foilMaterial(textures.packFront);
    const backMaterial = foilMaterial(textures.packBack);
    backMaterial.color.setScalar(0.45);
    this.packMaterials.push(frontMaterial, backMaterial);
    this.front = sheetMesh(this.frontGrid, frontMaterial);
    this.back = sheetMesh(this.backGrid, backMaterial);
    this.stripMaterial = foilMaterial(textures.packFront, true);
    this.stripMaterial.side = THREE.DoubleSide;
    this.strip = sheetMesh(buildGrid(STRIP_COLS, STRIP_ROWS, POUCH.tearV, 1, false), this.stripMaterial);
    this.pack.add(this.front.mesh, this.back.mesh, this.strip.mesh);

    // Depth without touching the art: the studio reflected (and turning), a faint embossed lattice, the band metallic,
    // and the foil darkening toward its edges where it curves away.
    const surface = foilSurfaceMap(
      textures.packFront.image as CanvasImageSource & { width: number; height: number },
    );
    const emboss = embossTexture();
    this.foilMaps = [surface, emboss];
    for (const m of [...this.packMaterials, this.stripMaterial]) {
      m.envMap = this.environment;
      m.envMapIntensity = 0.3;
      m.metalness = 1;
      m.roughness = 1;
      m.metalnessMap = surface;
      m.roughnessMap = surface;
      m.bumpMap = emboss;
      m.bumpScale = 0.3;
      // The glint: a soft band of light crossing the waiting foil (foilGlint), strongest on the metal.
      m.onBeforeCompile = (shader) => {
        shader.uniforms.glintAt = this.glint.at;
        shader.uniforms.glintStrength = this.glint.strength;
        shader.fragmentShader = shader.fragmentShader
          .replace(
            "#include <common>",
            "#include <common>\nuniform float glintAt; uniform float glintStrength;",
          )
          .replace(
            "#include <opaque_fragment>",
            `float rim = pow(1.0 - abs(dot(normalize(vNormal), normalize(vViewPosition))), 2.2);
          float glintD = vMapUv.x * 0.55 + (1.0 - vMapUv.y) * 0.45;
          outgoingLight += vec3(1.0, 0.98, 0.94) * glintStrength * (0.35 + 0.65 * metalnessFactor) * exp(-pow((glintD - glintAt) / 0.08, 2.0));
          outgoingLight *= 1.0 - 0.65 * rim;
          #include <opaque_fragment>`,
          );
      };
    }

    const glow = glowTexture(false);
    const sprite = (opacity: number, scale: number, color = 0xffffff) => {
      const s = new THREE.Sprite(
        new THREE.SpriteMaterial({
          map: glow,
          color,
          transparent: true,
          depthWrite: false,
          blending: THREE.AdditiveBlending,
          opacity,
        }),
      );
      s.scale.setScalar(scale);
      return s;
    };
    // No light on the pack at all. Ailton, 2026-11-26: "when I open the pack, there's a small glow that goes on top of the card.
    // Can you remove that?" (a sprite and a point light at the tear line). QA, 2026-11-27: a bright point at the seal's upper
    // right while the pack waits (the hint dot ending its sweep past the corner) and at the strip's end while it tears (the
    // seam's thread of light). The words "Swipe across the top to tear it open" carry the hint.
    // The light is in the scene, not in the pack: when the pack goes, the number of lights must not change, or every lit
    // material is compiled again in the middle of the sequence.
    this.pack.position.set(0, PACK_Y, 0);
    this.pack.scale.setScalar(PACK_SCALE);
    this.scene.add(this.pack);

    // The dotted line across the seal (ticket 57, round 31 S1): ivory dashes with a dark halo and a chevron at the left end, on
    // the front sheet, following its surface as it breathes and dents. Visible at the warm-up so its program is compiled first.
    this.tearLine = tearLineMesh();
    this.pack.add(this.tearLine.mesh);

    // A few motes in the band's colour, drifting.
    const moteGeometry = new THREE.BufferGeometry();
    const seeds = new Float32Array(MOTES * 4);
    for (let i = 0; i < MOTES; i++) {
      seeds[i * 4] = (i * 0.618034) % 1;
      seeds[i * 4 + 1] = (i * 0.754877) % 1;
      seeds[i * 4 + 2] = (i * 0.56984) % 1;
      seeds[i * 4 + 3] = 0.02 + ((i * 0.324717) % 1) * 0.03;
    }
    moteGeometry.setAttribute("position", new THREE.BufferAttribute(new Float32Array(MOTES * 3), 3));
    moteGeometry.setAttribute("seed", new THREE.BufferAttribute(seeds, 4));
    this.moteMaterial = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      uniforms: {
        uColor: { value: accent.clone().lerp(new THREE.Color(0xffffff), 0.3) },
        uAlpha: { value: 0.25 },
        uPx: { value: 1 },
      },
      vertexShader: `attribute vec4 seed; uniform float uPx; void main() {
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          gl_Position = projectionMatrix * mv;
          gl_PointSize = seed.w * uPx / -mv.z;
        }`,
      fragmentShader: `uniform vec3 uColor; uniform float uAlpha; void main() {
          float d = length(gl_PointCoord - 0.5) * 2.0;
          gl_FragColor = vec4(uColor, pow(1.0 - clamp(d, 0.0, 1.0), 2.0) * uAlpha);
          #include <colorspace_fragment>
        }`,
    });
    this.motes = new THREE.Points(moteGeometry, this.moteMaterial);
    this.motes.frustumCulled = false;
    this.scene.add(this.motes);

    this.ribbon = new RibbonMesh(options.font ?? "system-ui, sans-serif");
    this.getTickerText = options.getTickerText ?? (() => "");
    this.scene.add(this.ribbon.group);
    this.fragments = new FoilBurst(frontMaterial, this.environment);
    this.impactGlow = sprite(0, 1, accent.clone().lerp(new THREE.Color(0xfff4dc), 0.42).getHex());
    this.impactGlow.position.z = -0.25;
    this.pack.add(this.fragments.group, this.impactGlow);

    // The Card's slab is built when the real Card's image has arrived (setCard).
    this.glass = new THREE.MeshStandardMaterial({
      color: new THREE.Color(0xdcecf0).lerp(accent, 0.12),
      transparent: true,
      opacity: 0.24,
      roughness: 0.03,
      metalness: 0.1,
      envMap: this.environment,
      envMapIntensity: 2.4,
      depthWrite: false,
    });
    this.card.visible = false;
    this.scene.add(this.card);
    // The card's own light: a soft glow behind it, and a point of light that travels round its edge as it comes out.
    this.cardGlow = sprite(0, 1, accent.clone().lerp(new THREE.Color(0xffffff), 0.7).getHex());
    this.cardGlow.renderOrder = 1;
    this.cardGlow.visible = false;
    this.scene.add(this.cardGlow);
    this.edgeLight = new THREE.PointLight(0xfff0d0, 0, 5, 1.3);
    this.scene.add(this.edgeLight);

    this.resize(options.width, options.height);
    this.writePouch(restState(0));
    if (!options.deferWarm) this.warm();
  }

  /**
   * The warm-up, for a scene built with `deferWarm`: the programs are compiled first without holding the main thread where the
   * browser can do that (it compiles them beside the page and says when they are ready), then everything is drawn once as
   * `warm` does, which by then only uploads the textures and buffers.
   */
  async warmUp(): Promise<void> {
    const parts: THREE.Object3D[] = [
      this.fragments.group,
      this.card,
      this.ribbon.group,
      this.cardGlow,
      this.pack,
    ];
    const was = parts.map((o) => o.visible);
    const glassWas = this.glass.visible;
    for (const o of parts) o.visible = true;
    this.glass.visible = true;
    try {
      await this.renderer.compileAsync(this.scene, this.camera);
    } catch {
      // a renderer that cannot compile ahead compiles in the warm-up draw below, as before
    } finally {
      parts.forEach((o, i) => {
        o.visible = was[i] ?? false;
      });
      this.glass.visible = glassWas;
    }
    this.warm();
  }

  /** The scene fills the view; the backdrop's glow is sized to it. */
  resize(width: number, height: number): void {
    this.viewWidth = width;
    this.viewHeight = height;
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    const distance = CAMERA_Z + 8;
    const planeHeight = 2 * distance * Math.tan(THREE.MathUtils.degToRad(FOV / 2));
    this.backdropMesh.scale.set(planeHeight * (width / height), planeHeight, 1);
    setUniform(this.backdrop, "aspect", width / height);
    setUniform(this.backdrop, "radius", Math.min(0.75, Math.max(0.52, 1.15 * (width / height))));
    setUniform(
      this.moteMaterial,
      "uPx",
      (height * Math.min(this.renderer.getPixelRatio(), 2)) / (2 * Math.tan((FOV * Math.PI) / 360)),
    );
  }

  /** How bright the stage's glow is: 1 while the pack waits, lower once the Card is out so the Card is the focus. */
  setStageBrightness(brightness: number): void {
    this.backdrop.uniforms.brightness!.value = brightness;
  }

  /** 1 shows the backdrop, 0 lets the Reveal show through it. The slab stays where it is. */
  setBackdropFade(fade: number): void {
    this.backdrop.uniforms.fade!.value = fade;
  }

  /** True once the real Card's slab is built: the burst waits for it. */
  get hasCard(): boolean {
    return this.cardBuilt;
  }

  /** How far along the seal the tear is, 0 to 1: what is visibly torn under the finger. */
  get tearFront(): number {
    return this.tear.front;
  }

  setCard(texture: THREE.Texture, width: number, height: number, detailCount: number): void {
    if (this.cardBuilt) return;
    texture.colorSpace = THREE.SRGBColorSpace;
    // No mipmaps: the slab is shown at about its own size, and generating them stalls a phone's GPU for a frame.
    texture.generateMipmaps = false;
    texture.minFilter = THREE.LinearFilter;
    this.cardAspect = width / height;
    const ch = 1 / this.cardAspect;
    const rounded = (inset: number) => {
      const w = 1 - inset * 2;
      const h = ch - inset * 2;
      const r = Math.max(0.001, SLAB_CORNER - inset);
      const sh = new THREE.Shape();
      sh.moveTo(-w / 2 + r, -h / 2);
      sh.lineTo(w / 2 - r, -h / 2);
      sh.absarc(w / 2 - r, -h / 2 + r, r, -Math.PI / 2, 0, false);
      sh.lineTo(w / 2, h / 2 - r);
      sh.absarc(w / 2 - r, h / 2 - r, r, 0, Math.PI / 2, false);
      sh.lineTo(-w / 2 + r, h / 2);
      sh.absarc(-w / 2 + r, h / 2 - r, r, Math.PI / 2, Math.PI, false);
      sh.lineTo(-w / 2, -h / 2 + r);
      sh.absarc(-w / 2 + r, -h / 2 + r, r, Math.PI, Math.PI * 1.5, false);
      return sh;
    };
    this.phases = scheduleFor(detailCount);
    const face = (flip: boolean) => {
      const g = new THREE.ShapeGeometry(rounded(0), 10);
      const uv = g.attributes.uv as THREE.BufferAttribute;
      const pos = g.attributes.position as THREE.BufferAttribute;
      for (let i = 0; i < uv.count; i++) {
        const u = pos.getX(i) + 0.5;
        uv.setXY(i, flip ? 1 - u : u, pos.getY(i) / ch + 0.5);
      }
      if (flip) {
        const index = g.index as THREE.BufferAttribute;
        for (let i = 0; i < index.count; i += 3) {
          const b = index.getX(i + 1);
          index.setX(i + 1, index.getX(i + 2));
          index.setX(i + 2, b);
        }
      }
      return g;
    };
    const front = new THREE.Mesh(
      face(false),
      new THREE.MeshBasicMaterial({ map: texture, alphaTest: 0.5, alphaToCoverage: true }),
    );
    front.position.z = ART_Z;
    const backTexture = plainBackTexture(this.cardAspect, `#${this.accent.getHexString()}`);
    const back = new THREE.Mesh(
      face(true),
      new THREE.MeshBasicMaterial({ map: backTexture, transparent: true, depthWrite: false }),
    );
    back.renderOrder = 2;
    back.position.z = -ART_Z;
    const bevel = 0.02;
    const body = new THREE.Mesh(
      new THREE.ExtrudeGeometry(rounded(bevel), {
        depth: SLAB_THICKNESS - 2 * bevel,
        bevelEnabled: true,
        bevelThickness: bevel,
        bevelSize: bevel,
        bevelSegments: 3,
        curveSegments: 10,
      }),
      this.glass,
    );
    body.geometry.translate(0, 0, -(SLAB_THICKNESS - 2 * bevel) / 2);
    body.renderOrder = 3;
    // A light sweep across the glass, and the emblem ring that pulses: both only while the slab hovers back-first.
    this.sheen = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      uniforms: { sweep: { value: -1 }, strength: { value: 0 } },
      vertexShader:
        "varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }",
      fragmentShader: `varying vec2 vUv; uniform float sweep; uniform float strength;
        void main(){
          float d = vUv.x * 0.7 + vUv.y * 0.5;
          float band = exp(-pow((d - sweep) / 0.07, 2.0)) + 0.35 * exp(-pow((d - sweep + 0.16) / 0.02, 2.0));
          gl_FragColor = vec4(1.0, 0.97, 0.9, band * strength);
        }`,
    });
    this.backSheet = new THREE.Mesh(face(true), this.sheen);
    this.backSheet.position.z = -ART_Z - 0.004;
    this.backSheet.renderOrder = 4;
    const frontSheet = new THREE.Mesh(face(false), this.sheen);
    frontSheet.position.z = ART_Z + 0.004;
    frontSheet.renderOrder = 4;
    this.card.add(front, back, body, this.backSheet, frontSheet);
    this.cardBuilt = true;
    this.warm();
  }

  get elapsedAfterTear(): number {
    return this.playedMs;
  }

  /** Where the seal sits on screen, as fractions of the view (y from the top). */
  tearLineOnScreen(): { left: number; right: number; y: number } {
    this.pack.updateMatrixWorld();
    this.camera.updateMatrixWorld();
    const project = (x: number) => {
      const point = new THREE.Vector3(x, TEAR_Y, 0).applyMatrix4(this.pack.matrixWorld).project(this.camera);
      return { x: (point.x + 1) / 2, y: (1 - point.y) / 2 };
    };
    const left = project(-POUCH.width / 2);
    const right = project(POUCH.width / 2);
    return { left: left.x, right: right.x, y: (left.y + right.y) / 2 };
  }

  /** The pouch's (u, v) under a point of the view (fractions from the top left), or undefined when it is not on it. */
  private pouchAt(x: number, y: number): { u: number; v: number } | undefined {
    this.pack.updateMatrixWorld(true);
    this.raycaster.setFromCamera(new THREE.Vector2(x * 2 - 1, 1 - y * 2), this.camera);
    const hit = this.raycaster.intersectObject(this.front.mesh, false)[0];
    return hit?.uv ? { u: hit.uv.x, v: hit.uv.y } : undefined;
  }

  /** The pack has been paid for and can be torn (or not yet): the dotted line shows, a swipe or a tap tears it. */
  setTearable(on: boolean): void {
    const opened = on && !this.tearable;
    this.tearable = on;
    if (!opened) return;
    const held = this.heldSwipe;
    const queued = this.queued;
    this.heldSwipe = undefined;
    this.queued = undefined;
    if (held) this.tear = beginDrag(held);
    else if (queued) this.ripForPlayer();
  }

  /** The pack is on screen (the flat pack it replaces has gone): its waiting movement comes in from rest. */
  wake(): void {
    this.awakening = true;
  }

  /** How far the waiting pack has floated up from rest and turned: its reflection on the floor follows it. */
  get packPose(): { y: number; rotY: number } {
    return { y: this.pack.position.y - PACK_Y, rotY: this.pack.rotation.y };
  }

  /** The dotted line's state and opacity, for the checks. */
  get tearLineView(): { state: TearLineState; opacity: number } {
    return { state: this.lineState, opacity: this.lineOpacity };
  }

  /** A finger is on the pack at (x, y): the foil dents toward it and the pack leans to it. */
  press(x: number, y: number): void {
    this.tilt.targetX = clamp01(x) * 2 - 1;
    this.tilt.targetY = clamp01(y) * 2 - 1;
    const at = this.pouchAt(x, y);
    this.finger = at ? { u: at.u, v: at.v, press: 0 } : undefined;
  }

  /** The finger left the pack. */
  liftFinger(): void {
    this.finger = undefined;
    this.tilt.targetX = 0;
    this.tilt.targetY = 0;
  }

  /** A swipe began: the seal will unzip from the corner it came from (a swipe to the right starts at the left). */
  swipeBegin(dx: number): void {
    if (!this.tearable && this.rippedAtMs === null) {
      this.heldSwipe = sideOfSwipe(dx);
      return;
    }
    if (!canStartTear(this.tearable, this.tear, this.rippedAtMs !== null)) return;
    this.tear = beginDrag(sideOfSwipe(dx));
  }

  /** The finger is at `x` (a fraction of the view's width): the seal splits there, and no further. */
  swipeMove(x: number): void {
    if (this.tear.mode !== "drag") return;
    const line = this.tearLineOnScreen();
    this.tear = dragTo(this.tear, (x - line.left) / (line.right - line.left));
  }

  /** The finger lifted after a swipe: past a third it finishes by itself, short of that the seal settles back. */
  swipeEnd(): void {
    if (this.heldSwipe) {
      this.heldSwipe = undefined;
      this.queued = "tap";
      return;
    }
    if (this.tear.mode === "drag") this.tear = letGo(this.tear);
  }

  /** Tears the whole seal for the Player (a tap, or the keyboard); before the pack can be torn, remembers it for then. */
  ripForPlayer(): void {
    if (!this.tearable && this.rippedAtMs === null) {
      this.queued = "tap";
      return;
    }
    if (!canStartTear(this.tearable, this.tear, this.rippedAtMs !== null)) return;
    this.tear = tap();
  }

  /** Jumps to the Card face up, once the pack can be torn (before that it does nothing). Safe before the first frame. */
  skip(): void {
    if (!this.tearable) return;
    this.tear = { ...this.tear, front: 1, target: 1, mode: "finish" };
    this.skipRequested = true;
    this.rip();
  }

  private rip(): void {
    if (this.rippedAtMs !== null) return;
    this.rippedAtMs = this.timeMs;
  }

  /** Writes the pouch's vertices for `state` and refreshes its normals. */
  private writePouch(state: PouchState): void {
    writeSheet(this.frontGrid, 1, state, this.front.positions);
    writeSheet(this.backGrid, -1, state, this.back.positions);
    for (const sheet of [this.front, this.back]) {
      const g = sheet.mesh.geometry;
      (g.getAttribute("position") as THREE.BufferAttribute).needsUpdate = true;
      g.computeVertexNormals();
      g.computeBoundingSphere();
    }
  }

  /** Advances to `nowMs` (any steady clock) and draws one frame. */
  update(nowMs: number): void {
    // A quarter of a second at most: a slow phone still plays in real time, a pause skips nothing.
    const dt = this.lastMs === null ? 0 : Math.min(MAX_FRAME_S, (nowMs - this.lastMs) / 1000);
    this.lastMs = nowMs;
    this.timeMs += dt * 1000;
    this.seconds += dt;

    if (this.rippedAtMs === null) {
      const stepped = stepTear(this.tear, dt * 1000);
      this.tear = stepped.tear;
      if (stepped.torn) this.rip();
    }
    // Hold the pack under tension while waiting for the card image.
    const since = this.rippedAtMs === null ? null : this.timeMs - this.rippedAtMs;
    if (since !== null) {
      this.playedMs = advanceAfterTear(
        this.playedMs,
        Math.min(since, dt * 1000),
        this.cardBuilt,
        this.skipRequested,
        this.phases,
      );
    }
    this.holding = !this.cardBuilt && this.playedMs === HOLD_AT_MS;
    const clock = phaseAt(since === null ? null : this.playedMs, this.phases);
    if (clock.phase !== this.phase) {
      this.phase = clock.phase;
      this.onPhase(clock.phase);
    }
    const e = this.playedMs;
    this.drawPouch(clock.phase, e, dt, since ?? 0);
    this.drawStage(e);
    this.drawCard(clock.phase, clock.t);
    this.drawRibbon();

    // The studio turns slowly and leans with the finger, so highlights travel over the foil.
    for (const m of [...this.packMaterials, this.stripMaterial]) {
      m.envMapRotation.y = this.seconds * 0.45 + this.tilt.x * 1.2;
    }
    const beforeRender = performance.now();
    const counts = this.renderer.info;
    const programs = counts.programs?.length ?? 0;
    const textures = counts.memory.textures;
    const geometries = counts.memory.geometries;
    this.renderer.clear();
    this.renderer.render(this.scene, this.camera);
    const afterRender = performance.now();
    this.profile = {
      renderMs: afterRender - beforeRender,
      phase: this.phase,
      played: this.playedMs,
      newPrograms: (counts.programs?.length ?? 0) - programs,
      newTextures: counts.memory.textures - textures,
      newGeometries: counts.memory.geometries - geometries,
      drawCalls: counts.render.calls,
    };
  }

  /** What the last frame cost and what it created on the GPU: read by the frame-time checks. */
  profile = {
    renderMs: 0,
    phase: "idle" as string,
    played: 0,
    newPrograms: 0,
    newTextures: 0,
    newGeometries: 0,
    drawCalls: 0,
  };

  /** The pouch's own state at `e` ms after the tear (0 before it). */
  private pouchState(e: number, torn: boolean): PouchState {
    const s = restState(this.seconds);
    s.side = this.tear.side;
    s.front = torn ? 1 : this.tear.front;
    if (!torn) {
      s.finger = this.finger ? { ...this.finger, press: this.fingerPress } : undefined;
      return s;
    }
    s.recoil = recoilAt(e);
    s.breathe = 1 - smooth(800, 1500, e);
    return s;
  }

  private drawPouch(phase: Phase, e: number, dt: number, sinceMs: number): void {
    const { pack } = this;
    const torn = this.rippedAtMs !== null;
    const whole = phase === "idle";
    this.fingerPress = lerp(this.fingerPress, this.finger ? 1 : 0, 1 - Math.exp(-dt * 14));
    this.calm = lerp(this.calm, this.finger || this.tear.mode !== "idle" ? 1 : 0, 1 - Math.exp(-dt * 8));
    if (this.awakening) this.awake = Math.min(1, this.awake + dt / 1.4);
    this.tilt.x = lerp(this.tilt.x, this.tilt.targetX, 1 - Math.exp(-dt * 7));
    this.tilt.y = lerp(this.tilt.y, this.tilt.targetY, 1 - Math.exp(-dt * 7));
    const burst = burstAt(e);
    pack.visible = burst.progress < 1;
    this.fragments.update(burst);
    if (!pack.visible) return;

    const state = this.pouchState(e, torn);
    this.front.mesh.visible = this.back.mesh.visible = !burst.started;
    if (!burst.started) this.writePouch(state);
    this.drawTearLine(state, torn, dt);

    // The seal: the strip is free behind the finger, hinged at it, and falls once the tear is across.
    const fallMs = torn ? sinceMs : 0;
    stripPositions(
      STRIP_COLS,
      STRIP_ROWS,
      this.tear.side,
      torn ? 1 : this.tear.front,
      torn ? clamp01(fallMs / 400) : 0,
      this.strip.positions,
    );
    (this.strip.mesh.geometry.getAttribute("position") as THREE.BufferAttribute).needsUpdate = true;
    this.strip.mesh.geometry.computeVertexNormals();
    const drop = stripFall(torn ? fallMs - 250 : 0);
    this.strip.mesh.position.set(drop.x, drop.y, drop.z);
    this.strip.mesh.rotation.z = (this.tear.side === "left" ? -1 : 1) * drop.spin;
    this.stripMaterial.opacity = drop.opacity;
    this.strip.mesh.visible = (torn ? drop.opacity > 0.01 : true) && (torn || this.tear.front > 0 || whole);

    const charge = smooth(1250, HOLD_AT_MS, e);

    // Kick back into the stage to leave room for the flying pieces.
    const s = this.seconds;
    const dragging = this.tear.mode === "drag" || (!torn && this.tear.front > 0);
    const side = this.tear.side === "left" ? -1 : 1;
    const leanX = this.finger ? this.tilt.x : 0;
    const shiver = this.fingerPress * 0.006 * Math.sin(s * 47);
    const launch = smooth(320, 1430, e);
    const strain = charge * (1 - smooth(HOLD_AT_MS, HOLD_AT_MS + 120, e));
    const awake = smooth(0, 1, this.awake);
    const idle = idleMotion(s, awake * (1 - launch), this.calm);
    pack.position.set(
      0.03 * leanX + shiver + 0.09 * Math.sin(Math.PI * launch),
      PACK_Y + idle.y + 0.05 * state.recoil + 0.52 * launch,
      0.12 * this.fingerPress - 2.45 * launch + 0.16 * charge,
    );
    pack.rotation.set(
      idle.rotX + awake * (this.tilt.y * 0.14 - 0.1 * this.fingerPress) + 0.17 * launch,
      idle.rotY + awake * this.tilt.x * 0.3 + 0.54 * Math.sin(Math.PI * launch) - 0.22 * launch,
      (dragging ? side * 0.07 * this.tear.front : 0) +
        0.06 * state.recoil -
        0.19 * launch +
        0.025 * strain * Math.sin(s * 34),
    );
    for (const m of this.packMaterials) m.emissiveIntensity = 0.32 + 0.18 * charge;
    const glint = whole && !this.finger ? foilGlint(s) : { at: -1, strength: 0 };
    this.glint.at.value = glint.at;
    this.glint.strength.value = glint.strength * awake * (1 - this.calm);
    this.impactGlow.visible = burst.light > 0 || strain > 0;
    this.impactGlow.scale.setScalar(1.65 + 3.1 * burst.progress);
    this.impactGlow.material.opacity = 0.27 * strain + burst.light;
  }

  /** The dotted line: on the front sheet just under the seal, its dashes darker where the hint is, faded in or out. */
  private drawTearLine(state: PouchState, torn: boolean, dt: number): void {
    const now = tearLineState({ tearable: this.tearable, tear: this.tear, torn });
    if (now !== this.lineState) {
      this.lineState = now;
      this.onTearLine(now);
    }
    this.lineOpacity = tearLineOpacity(this.lineOpacity, now, dt * 1000);
    const { mesh, positions, material } = this.tearLine;
    mesh.visible = this.lineOpacity > 0.001;
    if (!mesh.visible) return;
    const hint = now === "shown" ? tearLineHint(this.seconds, this.finger?.u) : { at: -1, strength: 0 };
    setUniform(material, "opacity", this.lineOpacity * smooth(0, 1, this.awake));
    setUniform(material, "hintAt", (hint.at - (1 - LINE_SPAN) / 2) / LINE_SPAN);
    setUniform(material, "hintStrength", hint.strength);
    writeTearLine(state, positions);
    (mesh.geometry.getAttribute("position") as THREE.BufferAttribute).needsUpdate = true;
  }

  /** The stage: the glow swells a little with the light, a few motes drift, the foil catches light as it flies back. */
  private drawStage(e: number): void {
    const building = this.rippedAtMs === null ? 0 : smooth(800, 2200, e);
    const pulse = this.holding ? 0.5 + 0.5 * Math.sin(this.seconds * 4) : 0;
    setUniform(this.backdrop, "swell", 1 + 0.25 * building + 0.12 * pulse);
    const centre = new THREE.Vector3(0, PACK_Y, 0).project(this.camera);
    (this.backdrop.uniforms.centre!.value as THREE.Vector2).set((centre.x + 1) / 2, (centre.y + 1) / 2);

    const pos = this.motes.geometry.attributes.position as THREE.BufferAttribute;
    const seed = this.motes.geometry.attributes.seed as THREE.BufferAttribute;
    for (let i = 0; i < MOTES; i++) {
      const life = (this.timeMs * 0.00012 * (0.6 + seed.getY(i)) + seed.getX(i)) % 1;
      pos.setXYZ(
        i,
        (seed.getZ(i) - 0.5) * 3.2 * (0.5 + 0.5 * life) + Math.sin(this.seconds * 0.7 + i) * 0.05,
        -1.9 + life * 3.8,
        (seed.getY(i) - 0.5) * 1.4,
      );
    }
    pos.needsUpdate = true;
    setUniform(this.moteMaterial, "uAlpha", 0.22 + 0.2 * building);
  }

  private drawCard(phase: Phase, t: number): void {
    const { card } = this;
    const s = this.seconds;
    const e = this.playedMs;
    card.visible =
      this.cardBuilt &&
      (phase === "burst" || phase === "rise" || phase === "details" || phase === "flip" || phase === "done");
    if (!card.visible) {
      this.cardGlow.visible = false;
      this.edgeLight.intensity = 0;
      return;
    }
    if (!this.impact && phase === "burst") {
      this.impact = { position: this.pack.position.clone(), scale: this.pack.scale.x };
    }
    // Raised a little so the tape's lowest level has air beneath it, on tall and short phones alike.
    const restPos = new THREE.Vector3(0, -0.42, 0.2);
    const restScale = 0.91;
    const ch = 1 / this.cardAspect;
    const rect = this.getSlabRect() ?? {
      left: this.viewWidth * 0.1,
      top: this.viewHeight * 0.08,
      width: this.viewWidth * 0.8,
      height: (this.viewWidth * 0.8) / this.cardAspect,
    };
    const target = slabTarget(rect, { width: this.viewWidth, height: this.viewHeight });
    const targetZ = -ART_Z * target.width;
    const targetScaleY = target.height / ch;
    let glass = 1;
    let flipShine = 0;
    let flipSweep = 0;
    // The slab is the thing that came out of the pack: it leaves the burst back first, turning as it comes toward the viewer,
    // is nearest as the glow fills the frame, and settles into its hover while the glow falls back onto it.
    const nearest = new THREE.Vector3(0, -0.2, 0.5);
    const start = this.impact ?? { position: this.pack.position.clone(), scale: this.pack.scale.x };
    let edge = 0;
    if (phase === "burst") {
      const k = clamp01((e - BURST_MS) / (NEAREST_MS - BURST_MS));
      const out = 1 - (1 - k) ** 3;
      card.position.lerpVectors(start.position, nearest, out);
      // Back to the viewer all the way: it turns and rolls as it comes, but the face stays a secret until the end.
      card.rotation.set(
        0.42 * Math.sin(Math.PI * k),
        Math.PI - 1.15 * (1 - out) ** 1.5,
        0.9 * (1 - out) ** 1.2,
      );
      const w = lerp(0.78 * start.scale, 0.88, out);
      card.scale.set(w, w, w);
      edge = 1;
    } else if (phase === "rise") {
      const k = easeInOut(t);
      card.position.lerpVectors(nearest, restPos, k);
      card.rotation.set(0.05 * Math.sin(t * 7) * (1 - k), Math.PI + 0.12 * Math.sin(t * 6) * (1 - k), 0);
      const w = lerp(0.88, restScale, k);
      card.scale.set(w, w, w);
      edge = 1 - k;
    } else if (phase === "details") {
      // Still, apart from a very slow float of a few pixels.
      card.position.set(restPos.x, restPos.y + Math.sin(s * 0.5) * 0.008, restPos.z);
      card.rotation.set(0, Math.PI, 0);
      card.scale.set(restScale, restScale, restScale);
    } else if (phase === "flip") {
      // Gather, turn through a sweep of reflection, overshoot, settle: see flip.ts. Ends exactly on the Reveal's slab.
      const m = flipMotion(t);
      const p = clamp01(m.turn);
      card.position.set(
        lerp(restPos.x, target.x, p),
        lerp(restPos.y, target.y, p) - 0.02 * Math.max(0, -m.turn) * 8,
        lerp(restPos.z, targetZ, p) + 0.55 * m.lunge,
      );
      card.rotation.set(
        -0.16 * m.lunge,
        Math.PI * (1 + m.turn),
        0.04 * Math.sin(Math.PI * 2 * Math.min(1, m.sweep)) * (1 - p),
      );
      const grow = 1 + 0.015 * Math.max(0, m.turn - 1) * 6;
      card.scale.set(
        lerp(restScale, target.width, p) * grow,
        lerp(restScale, targetScaleY, p) * grow,
        lerp(restScale, target.width, p) * grow,
      );
      glass = m.glass;
      flipShine = m.shine;
      flipSweep = m.sweep;
    } else {
      card.position.set(target.x, target.y, targetZ);
      card.rotation.set(0, 0, 0);
      card.scale.set(target.width, targetScaleY, target.width);
      glass = 0;
    }
    // The case melts into the picture of it at the very end, so the last frame is the Reveal's slab and nothing else.
    this.glass.opacity = (0.24 + 0.3 * edge) * glass;
    this.glass.envMapIntensity = (2.4 + 2.4 * edge) * glass;
    this.glass.visible = glass > 0.001;

    // One light sweep crosses the glass as the details begin; through the turn one bright band crosses it once.
    const hovering = phase === "details";
    if (this.sheen) {
      const intro = clamp01((e - FIRST_DETAIL_MS) / 2000);
      this.sheen.uniforms.sweep!.value = phase === "flip" ? -0.3 + 1.7 * flipSweep : -0.5 + 2 * intro;
      this.sheen.uniforms.strength!.value =
        phase === "flip" ? 0.95 * flipShine : hovering && intro < 1 ? 0.55 * Math.sin(Math.PI * intro) : 0;
    }
    // Its own light: the glow behind it grows to fill the frame and falls back, and a point of light runs round its edge.
    const exposure = exposureAt(e);
    const slabWidth = card.scale.x;
    this.cardGlow.visible = exposure.glow > 0.001 || edge > 0;
    this.cardGlow.position.set(card.position.x, card.position.y, card.position.z - 0.1);
    this.cardGlow.scale.setScalar(slabWidth * (1.5 + 9 * exposure.glow));
    (this.cardGlow.material as THREE.SpriteMaterial).opacity = 0.55 * Math.max(edge * 0.6, exposure.white);
    const sweep = e * 0.0045;
    this.edgeLight.position.set(
      card.position.x + Math.cos(sweep) * slabWidth * 0.7,
      card.position.y + Math.sin(sweep) * slabWidth * 0.9,
      card.position.z + 0.5,
    );
    this.edgeLight.intensity = 6 * edge;
    // Where the DOM white is centred, and how far it has spread: out from the card's own edge to the whole frame.
    const screen = card.position.clone().project(this.camera);
    const diagonal = Math.hypot(this.viewWidth, this.viewHeight);
    this.exposureView = {
      white: exposure.white,
      tint: this.glowTint,
      x: ((screen.x + 1) / 2) * this.viewWidth,
      y: ((1 - screen.y) / 2) * this.viewHeight,
      inner: lerp(0, diagonal * 1.1, exposure.glow ** 1.4),
      outer: lerp(slabWidth * this.viewWidth * 0.55, diagonal * 1.4, exposure.glow),
    };
  }

  /** The slab's glow as the host paints it over the canvas: centred on the card, spreading from its edge to the whole frame. */
  get exposure() {
    return this.exposureView;
  }

  private drawRibbon() {
    const mark = (phase: Phase) => this.phases.find((p) => p.phase === phase)?.startMs ?? 0;
    const winding = windingAt(this.playedMs, { flipStartMs: mark("flip"), doneStartMs: mark("done") });
    const ribbon = this.ribbon;
    ribbon.group.visible = this.card.visible && winding.head - winding.tail > 0.002;
    if (!ribbon.group.visible) return;
    const { position, scale } = this.card;
    ribbon.group.position.set(position.x, position.y, position.z + ART_Z * scale.x * winding.release);
    ribbon.setText(this.getTickerText());
    ribbon.update(
      winding,
      scale.x,
      scale.y / this.cardAspect,
      Number(document.timeline.currentTime ?? performance.now()),
    );
  }

  /** Frees everything the scene made or was given. The host frees the renderer. */
  dispose(): void {
    this.scene.traverse((object) => {
      const mesh = object as THREE.Mesh;
      mesh.geometry?.dispose();
      for (const material of [mesh.material].flat()) {
        if (!material) continue;
        const maps = material as { map?: THREE.Texture | null; emissiveMap?: THREE.Texture | null };
        maps.map?.dispose();
        maps.emissiveMap?.dispose();
        material.dispose();
      }
    });
    this.environment.dispose();
    for (const t of this.foilMaps) t.dispose();
    this.glass.dispose();
  }
}

function plainBackTexture(aspect: number, accent: string): THREE.CanvasTexture {
  const w = 384;
  const h = Math.round(w / aspect);
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const g = canvas.getContext("2d");
  if (g) {
    const tint = new THREE.Color(accent).lerp(new THREE.Color(0xffffff), 0.7);
    const tintCss = `${Math.round(tint.r * 255)},${Math.round(tint.g * 255)},${Math.round(tint.b * 255)}`;
    // The case: a faint wash in the band's colour, brighter toward the rims.
    const wash = g.createLinearGradient(0, 0, w, h);
    wash.addColorStop(0, `rgba(${tintCss},0.34)`);
    wash.addColorStop(0.5, `rgba(${tintCss},0.18)`);
    wash.addColorStop(1, `rgba(${tintCss},0.3)`);
    g.fillStyle = wash;
    g.fillRect(0, 0, w, h);
    g.strokeStyle = "rgba(255,255,255,0.85)";
    g.lineWidth = 5;
    g.strokeRect(6, 6, w - 12, h - 12);
    g.strokeStyle = "rgba(255,255,255,0.4)";
    g.lineWidth = 2;
    g.strokeRect(20, 20, w - 40, h - 40);
    // The label's reverse.
    g.fillStyle = "rgba(235,242,246,0.38)";
    g.fillRect(34, 34, w - 68, h * 0.085);
    g.fillStyle = "rgba(255,255,255,0.22)";
    for (let k = 0; k < 4; k++) g.fillRect(48 + k * 7, 44, 2, h * 0.085 - 20);
    // The Card's back, seen through the plastic.
    const px = 52;
    const py = h * 0.16;
    const pw = w - 104;
    const ph = h * 0.74;
    const panel = g.createLinearGradient(0, py, 0, py + ph);
    panel.addColorStop(0, "rgba(8,10,14,0.93)");
    panel.addColorStop(1, "rgba(14,17,22,0.9)");
    g.fillStyle = panel;
    g.fillRect(px, py, pw, ph);
    g.strokeStyle = "rgba(255,255,255,0.28)";
    g.lineWidth = 2;
    g.strokeRect(px + 10, py + 10, pw - 20, ph - 20);
    const cx = w / 2;
    const cy = py + ph / 2;
    g.strokeStyle = accent;
    g.shadowColor = accent;
    g.shadowBlur = 22;
    g.lineWidth = 8;
    g.beginPath();
    g.arc(cx, cy, 82, 0, Math.PI * 2);
    g.stroke();
    g.shadowBlur = 0;
  }
  const t = new THREE.CanvasTexture(canvas);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

/**
 * A map for the pack's metalness (blue) and roughness (green) made from its own art: the coloured band is a polished
 * metal, the black foil a satin one.
 */
function foilSurfaceMap(image: CanvasImageSource & { width: number; height: number }): THREE.CanvasTexture {
  const w = 300;
  const h = Math.round((w * image.height) / image.width);
  const source = document.createElement("canvas");
  source.width = w;
  source.height = h;
  const sg = source.getContext("2d", { willReadFrequently: true });
  const out = document.createElement("canvas");
  out.width = w;
  out.height = h;
  const og = out.getContext("2d");
  if (sg && og) {
    sg.drawImage(image, 0, 0, w, h);
    const px = sg.getImageData(0, 0, w, h);
    const d = px.data;
    for (let i = 0; i < d.length; i += 4) {
      const hi = Math.max(d[i] ?? 0, d[i + 1] ?? 0, d[i + 2] ?? 0);
      const lo = Math.min(d[i] ?? 0, d[i + 1] ?? 0, d[i + 2] ?? 0);
      const band = hi > 110 && (hi - lo) / hi > 0.5;
      d[i] = 0;
      d[i + 1] = band ? 55 : 140; // roughness 0.22 on the band, 0.5 elsewhere
      d[i + 2] = band ? 230 : 28; // metalness 0.9 on the band, 0.16 elsewhere
      d[i + 3] = 255;
    }
    og.putImageData(px, 0, 0);
  }
  return new THREE.CanvasTexture(out);
}

/** A faint diamond lattice, as a bump map, repeated over the foil. */
function embossTexture(): THREE.CanvasTexture {
  const size = 128;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const g = canvas.getContext("2d");
  if (g) {
    g.fillStyle = "#808080";
    g.fillRect(0, 0, size, size);
    g.strokeStyle = "#c8c8c8";
    g.lineWidth = 3;
    g.beginPath();
    g.moveTo(0, size / 2);
    g.lineTo(size / 2, 0);
    g.lineTo(size, size / 2);
    g.lineTo(size / 2, size);
    g.closePath();
    g.stroke();
  }
  const t = new THREE.CanvasTexture(canvas);
  t.wrapS = THREE.RepeatWrapping;
  t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(9, 15);
  return t;
}

/** The dotted line's strip: two rows of vertices across the seal, rewritten each frame on the front sheet's surface. */
function tearLineMesh(): {
  mesh: THREE.Mesh;
  positions: Float32Array;
  material: THREE.ShaderMaterial;
} {
  const n = (LINE_SEGMENTS + 1) * 2;
  const positions = new Float32Array(n * 3);
  const uvs = new Float32Array(n * 2);
  const indices: number[] = [];
  for (let c = 0; c <= LINE_SEGMENTS; c++) {
    for (let r = 0; r < 2; r++) {
      const i = c * 2 + r;
      uvs[i * 2] = c / LINE_SEGMENTS;
      uvs[i * 2 + 1] = r;
    }
    if (c < LINE_SEGMENTS) {
      const a = c * 2;
      indices.push(a, a + 2, a + 3, a, a + 3, a + 1);
    }
  }
  const geometry = new THREE.BufferGeometry();
  const attribute = new THREE.BufferAttribute(positions, 3);
  attribute.setUsage(THREE.DynamicDrawUsage);
  geometry.setAttribute("position", attribute);
  geometry.setAttribute("uv", new THREE.BufferAttribute(uvs, 2));
  geometry.setIndex(indices);
  const material = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
    uniforms: {
      ink: { value: new THREE.Color("#f4efe4") },
      halo: { value: new THREE.Color("#07090c") },
      opacity: { value: 0 },
      hintAt: { value: -1 },
      hintStrength: { value: 0 },
    },
    vertexShader:
      "varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }",
    // About 13 bold ivory dashes after a chevron at the left end (the way to swipe), as in the picked mockup: each with a dark edge
    // and a soft shaded band along the line, so it reads on silver and gold alike. Where the hint is, the dashes thicken a little.
    fragmentShader: `uniform vec3 ink; uniform vec3 halo; uniform float opacity; uniform float hintAt; uniform float hintStrength;
      varying vec2 vUv;
      void main() {
        float k = hintStrength * exp(-pow((vUv.x - hintAt) / 0.08, 2.0));
        float y = abs(vUv.y - 0.5) * 2.0;
        float along = fract((vUv.x - 0.07) * 13.0);
        float dash = step(0.07, vUv.x) * smoothstep(0.0, 0.04, along) * (1.0 - smoothstep(0.58, 0.62, along));
        float core = dash * (1.0 - smoothstep(0.26 + 0.06 * k, 0.32 + 0.08 * k, y));
        float rim = dash * (1.0 - smoothstep(0.4, 0.62, y));
        float band = (1.0 - smoothstep(0.45, 1.0, y)) * step(0.0, vUv.x);
        float cx = (vUv.x - 0.005) / 0.04;
        float inside = step(0.0, cx) * step(cx, 1.0);
        float d = abs(cx - (1.0 - y));
        float chevron = inside * (1.0 - smoothstep(0.22, 0.3, d)) * (1.0 - smoothstep(0.85, 0.9, y));
        float chevronRim = inside * (1.0 - smoothstep(0.34, 0.5, d)) * (1.0 - smoothstep(0.9, 0.98, y));
        float c = max(core, chevron);
        float h = max(max(rim, chevronRim) * 0.75, band * 0.24);
        float ends = 1.0 - smoothstep(0.96, 1.0, vUv.x);
        gl_FragColor = vec4(mix(halo, ink, c), max(c, h) * ends * opacity * (0.9 + 0.1 * k));
        #include <colorspace_fragment>
      }`,
  });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.frustumCulled = false;
  mesh.renderOrder = 1;
  writeTearLine(restState(0), positions);
  return { mesh, positions, material };
}

/** The line's vertices on the front sheet for `state`, lifted a hair off the foil so it is never inside it. */
function writeTearLine(state: PouchState, out: Float32Array): void {
  for (let c = 0; c <= LINE_SEGMENTS; c++) {
    const u = (1 - LINE_SPAN) / 2 + (LINE_SPAN * c) / LINE_SEGMENTS;
    for (let r = 0; r < 2; r++) {
      const at = (c * 2 + r) * 3;
      pouchVertex(u, LINE_V + (r === 0 ? -LINE_HALF_V : LINE_HALF_V), 1, state, out, at);
      out[at + 2] = (out[at + 2] ?? 0) + LINE_LIFT;
    }
  }
}
