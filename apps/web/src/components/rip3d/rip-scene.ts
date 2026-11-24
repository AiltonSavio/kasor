import * as THREE from "three";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import { CAMERA, type Rect, slabTarget } from "@/lib/rip3d/handover";
import {
  buildSheet,
  PACK_HEIGHT,
  PACK_WIDTH,
  packDepth,
  peelStrip,
  type Sheet,
  TEAR_V,
} from "@/lib/rip3d/pack-shape";
import { heldElapsed, type Phase, phaseAt, RIP_DURATION_MS } from "@/lib/rip3d/timeline";
import { type Trace, traceEnd, traceMove, traceStart } from "@/lib/rip3d/trace";
import { foilMaterial, sheetGeometry } from "./pack-mesh";

export interface RipTextures {
  packFront: THREE.Texture;
  /** The pack has no back art of its own: pass the front again and it is darkened. */
  packBack: THREE.Texture;
  /** The spotlight picture. Its grey is tinted with the pack's band colour. */
  backdrop: THREE.Texture;
}

export interface RipSceneOptions {
  renderer: THREE.WebGLRenderer;
  width: number;
  height: number;
  textures: RipTextures;
  /** The pack's band colour: tints the backdrop, the light, the tunnel, the burst and the bloom. */
  accent: string;
  /** Where the Reveal draws its slab, in pixels; read every frame. The slab turns onto exactly that place. */
  getSlabRect?: () => Rect | undefined;
  onPhase?: (phase: Phase) => void;
}

const CAMERA_Z = CAMERA.z;
const FOV = CAMERA.fov;
/** A slab is this thick for its width (a real PSA case is about a tenth). */
const SLAB_THICKNESS = 0.09;
const SLAB_CORNER = 0.05;
const ART_Z = 0.03;
const PACK_SCALE = 1.21;
const PACK_Y = -0.5;
const TEAR_Y = (TEAR_V - 0.5) * PACK_HEIGHT;
const AUTO_TRACE_MS = 480;
const MAX_FRAME_S = 0.25;
const STREAKS = 260;
const SHARDS = 420;

const clamp01 = (x: number) => Math.min(1, Math.max(0, x));
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const smooth = (a: number, b: number, x: number) => {
  const k = clamp01((x - a) / (b - a));
  return k * k * (3 - 2 * k);
};
const easeOut = (t: number) => 1 - (1 - clamp01(t)) ** 3;
const easeInOut = (t: number) => {
  const k = clamp01(t);
  return k < 0.5 ? 4 * k * k * k : 1 - (-2 * k + 2) ** 3 / 2;
};
const easeOutBack = (t: number) => {
  const k = clamp01(t) - 1;
  return 1 + 2.2 * k * k * k + 1.2 * k * k;
};

/** A repeatable stream of numbers in 0..1, so every Rip scatters its pieces the same way. */
function scatter(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** A soft round glow, or a ring, as a texture built from numbers (no canvas, so it runs on a phone). */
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

/** One streak of light: bright in the middle, fading at both ends and both edges. */
function streakTexture(): THREE.DataTexture {
  const w = 8;
  const h = 64;
  const data = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const across = 1 - Math.abs((x + 0.5) / w - 0.5) * 2;
      const along = Math.sin(((y + 0.5) / h) * Math.PI);
      const i = (y * w + x) * 4;
      data[i] = data[i + 1] = data[i + 2] = 255;
      data[i + 3] = Math.round(across ** 1.5 * along ** 1.2 * 255);
    }
  }
  const texture = new THREE.DataTexture(data, w, h, THREE.RGBAFormat);
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearFilter;
  texture.needsUpdate = true;
  return texture;
}

function dashTexture(): THREE.DataTexture {
  const data = new Uint8Array(16 * 4);
  for (let x = 0; x < 16; x++) {
    data[x * 4] = data[x * 4 + 1] = data[x * 4 + 2] = 255;
    data[x * 4 + 3] = x < 10 ? 255 : 0;
  }
  const texture = new THREE.DataTexture(data, 16, 1, THREE.RGBAFormat);
  texture.wrapS = THREE.RepeatWrapping;
  texture.repeat.set(21, 1);
  texture.magFilter = THREE.NearestFilter;
  texture.minFilter = THREE.NearestFilter;
  texture.needsUpdate = true;
  return texture;
}

/**
 * The Rip: a foil pack the Player tears open, its flight through a tunnel of light, the burst,
 * and the Card that rises and turns over. The host owns the canvas, the clock and the words on
 * top; this owns everything drawn in 3D.
 */
export class RipScene {
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  private readonly camera: THREE.PerspectiveCamera;
  private readonly overlay = new THREE.Scene();
  private readonly overlayCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private readonly flash: THREE.ShaderMaterial;
  private readonly onPhase: (phase: Phase) => void;

  private readonly backdrop: THREE.ShaderMaterial;
  private readonly pack = new THREE.Group();
  private readonly packMaterials: THREE.MeshStandardMaterial[] = [];
  private readonly strip = new THREE.Group();
  private readonly stripSheets: { sheet: Sheet; geometry: THREE.BufferGeometry }[] = [];
  private readonly stripMaterials: THREE.MeshStandardMaterial[] = [];
  private readonly tearLine: THREE.Mesh;
  private readonly cutLine: THREE.Mesh;
  private readonly hintDot: THREE.Sprite;
  private readonly spill: THREE.Sprite;
  private readonly spillLight: THREE.PointLight;
  private readonly sheenLight: THREE.PointLight;
  private readonly streaks: THREE.InstancedMesh;
  private readonly streakState: {
    angle: number;
    radius: number;
    z: number;
    length: number;
    pace: number;
  }[] = [];
  private readonly tunnelGlow: THREE.Sprite;
  private readonly shards: THREE.InstancedMesh;
  private readonly shardState: {
    direction: THREE.Vector3;
    axis: THREE.Vector3;
    speed: number;
    spin: number;
    size: number;
  }[] = [];
  private readonly ring: THREE.Sprite;
  private readonly core: THREE.Sprite;
  private readonly card = new THREE.Group();

  private readonly matrix = new THREE.Matrix4();
  private readonly quaternion = new THREE.Quaternion();
  private readonly position = new THREE.Vector3();
  private readonly scaling = new THREE.Vector3();
  private readonly zAxis = new THREE.Vector3(0, 0, 1);

  private readonly getSlabRect: () => Rect | undefined;
  private readonly accent: THREE.Color;
  private readonly backdropMesh: THREE.Mesh;
  private readonly environment: THREE.Texture;
  private readonly glass: THREE.MeshStandardMaterial;
  private foilMaps: THREE.Texture[] = [];
  private cardBuilt = false;
  private cardAspect = 0.6875;
  private holding = false;
  private viewWidth = 1;
  private viewHeight = 1;
  private lastMs: number | null = null;
  /** The scene's own clock: it only advances while frames are drawn, a little at a time. */
  private timeMs = 0;
  private drawnPeel = { from: -1, to: -1 };
  private seconds = 0;
  private rippedAtMs: number | null = null;
  private phase: Phase = "idle";
  private trace: Trace | null = null;
  private autoTraceFromMs: number | null = null;
  private peel = { from: 0, to: 0 };
  private tilt = { x: 0, y: 0, targetX: 0, targetY: 0 };
  private calm = 0;

  constructor(options: RipSceneOptions) {
    this.renderer = options.renderer;
    this.onPhase = options.onPhase ?? (() => {});
    this.getSlabRect = options.getSlabRect ?? (() => undefined);
    const accent = new THREE.Color(options.accent);
    this.accent = accent;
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
    const rim = new THREE.DirectionalLight(accent, 1.4);
    rim.position.set(2.6, -1, 1.5);
    this.scene.add(rim);
    this.sheenLight = new THREE.PointLight(0xffffff, 0.35, 6, 1.6);
    this.scene.add(this.sheenLight);

    // Backdrop: the spotlight picture in grey, tinted with the pack's band colour, crossfaded away at the hand-over.
    const peak = Math.max(accent.r, accent.g, accent.b, 0.001);
    const hue = new THREE.Color(accent.r / peak, accent.g / peak, accent.b / peak);
    hue.r **= 1.6;
    hue.g **= 1.6;
    hue.b **= 1.6;
    this.backdrop = new THREE.ShaderMaterial({
      uniforms: {
        map: { value: textures.backdrop },
        tint: { value: 1 },
        light: { value: 0.85 },
        fade: { value: 1 },
        hue: { value: hue },
        cover: { value: new THREE.Vector4(0, 0, 1, 1) },
      },
      vertexShader: `varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
      fragmentShader: `uniform sampler2D map; uniform float tint; uniform float light; uniform float fade; uniform vec3 hue; uniform vec4 cover; varying vec2 vUv;
        void main() {
          vec3 c = texture2D(map, vUv * cover.zw + cover.xy).rgb;
          float grey = dot(c, vec3(0.299, 0.587, 0.114));
          // Saturated in the body of the cone, white-hot where the picture is brightest.
          vec3 body = grey * mix(vec3(1.0), hue, tint) * 1.35;
          float hot = smoothstep(0.5, 0.95, grey);
          vec3 lit = mix(body, vec3(1.0), hot * 0.85 * light);
          gl_FragColor = vec4(lit * light, fade);
          #include <colorspace_fragment>
        }`,
      depthWrite: false,
      transparent: true,
    });
    this.backdropMesh = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), this.backdrop);
    this.backdropMesh.position.z = -8;
    this.backdropMesh.renderOrder = -10;
    this.scene.add(this.backdropMesh);
    this.resize(options.width, options.height);

    // The pack: front and back sheets below the tear line, and the strip above it.
    for (const side of ["front", "back"] as const) {
      const map = side === "front" ? textures.packFront : textures.packBack;
      const body = buildSheet({ side, vFrom: 0, vTo: TEAR_V, cols: 28, rows: 44 });
      const bodyMaterial = foilMaterial(map);
      if (side === "back") bodyMaterial.color.setScalar(0.45);
      this.packMaterials.push(bodyMaterial);
      this.pack.add(new THREE.Mesh(sheetGeometry(body), bodyMaterial));
      const sheet = buildSheet({ side, vFrom: TEAR_V, vTo: 1, cols: 40, rows: 5 });
      const geometry = sheetGeometry(sheet);
      const stripMaterial = foilMaterial(map, true);
      if (side === "back") stripMaterial.color.setScalar(0.45);
      this.stripMaterials.push(stripMaterial);
      this.stripSheets.push({ sheet, geometry });
      this.strip.add(new THREE.Mesh(geometry, stripMaterial));
    }
    this.pack.add(this.strip);
    // Depth without touching the art: the studio reflected (and turning), a faint embossed lattice, the band metallic,
    // and the foil darkening toward its edges where it curves away.
    const surface = foilSurfaceMap(
      textures.packFront.image as CanvasImageSource & { width: number; height: number },
    );
    const emboss = embossTexture();
    this.foilMaps = [surface, emboss];
    for (const m of [...this.packMaterials, ...this.stripMaterials]) {
      m.envMap = this.environment;
      m.envMapIntensity = 0.3;
      m.metalness = 1;
      m.roughness = 1;
      m.metalnessMap = surface;
      m.roughnessMap = surface;
      m.bumpMap = emboss;
      m.bumpScale = 0.3;
      m.onBeforeCompile = (shader) => {
        shader.fragmentShader = shader.fragmentShader.replace(
          "#include <opaque_fragment>",
          `float rim = pow(1.0 - abs(dot(normalize(vNormal), normalize(vViewPosition))), 2.2);
          outgoingLight *= 1.0 - 0.65 * rim;
          #include <opaque_fragment>`,
        );
      };
    }

    const lineZ = packDepth(0.5, TEAR_V) + 0.012;
    this.tearLine = new THREE.Mesh(
      new THREE.PlaneGeometry(PACK_WIDTH * 0.96, 0.012),
      new THREE.MeshBasicMaterial({ map: dashTexture(), transparent: true, depthWrite: false }),
    );
    this.tearLine.position.set(0, TEAR_Y, lineZ);
    this.pack.add(this.tearLine);
    this.cutLine = new THREE.Mesh(
      new THREE.PlaneGeometry(1, 0.022),
      new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, depthWrite: false }),
    );
    this.cutLine.position.set(0, TEAR_Y, lineZ + 0.002);
    this.pack.add(this.cutLine);
    const glow = glowTexture(false);
    this.hintDot = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: glow,
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      }),
    );
    this.hintDot.scale.setScalar(0.16);
    this.pack.add(this.hintDot);

    this.spill = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: glow,
        color: accent.clone().lerp(new THREE.Color(0xffffff), 0.3),
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        depthTest: false,
        opacity: 0,
      }),
    );
    this.spill.position.set(0, TEAR_Y + 0.03, 0.12);
    this.spill.renderOrder = 5;
    this.pack.add(this.spill);
    this.spillLight = new THREE.PointLight(accent.clone().lerp(new THREE.Color(0xffffff), 0.15), 0, 4, 1.4);
    this.spillLight.position.set(0, TEAR_Y + 0.1, 0.5);
    this.pack.add(this.spillLight);

    this.pack.position.set(0, PACK_Y, 0);
    this.pack.scale.setScalar(PACK_SCALE);
    this.scene.add(this.pack);

    // The tunnel: streaks of light rushing past the camera.
    const random = scatter(20261115);
    const streak = new THREE.PlaneGeometry(0.05, 1);
    streak.rotateX(Math.PI / 2);
    this.streaks = new THREE.InstancedMesh(
      streak,
      new THREE.MeshBasicMaterial({
        map: streakTexture(),
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        side: THREE.DoubleSide,
        opacity: 0,
      }),
      STREAKS,
    );
    const white = new THREE.Color(0xffffff);
    for (let i = 0; i < STREAKS; i++) {
      this.streakState.push({
        angle: random() * Math.PI * 2,
        radius: 1.05 + random() ** 1.6 * 3.4,
        z: -56 + random() * 62,
        length: 2.5 + random() * 6,
        pace: 0.6 + random() * 0.8,
      });
      this.streaks.setColorAt(i, accent.clone().lerp(white, random() < 0.3 ? 0.9 : random() * 0.35));
    }
    this.streaks.frustumCulled = false;
    this.streaks.visible = false;
    this.scene.add(this.streaks);
    this.tunnelGlow = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: glow,
        color: accent,
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        opacity: 0,
      }),
    );
    this.tunnelGlow.position.set(0, 0, -30);
    this.tunnelGlow.scale.setScalar(34);
    this.scene.add(this.tunnelGlow);

    // The burst: shards flying out of where the pack was, and a ring of light.
    const shard = new THREE.BufferGeometry();
    shard.setAttribute(
      "position",
      new THREE.BufferAttribute(new Float32Array([0, 0.09, 0, -0.05, -0.05, 0, 0.06, -0.03, 0]), 3),
    );
    this.shards = new THREE.InstancedMesh(
      shard,
      new THREE.MeshBasicMaterial({
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        side: THREE.DoubleSide,
      }),
      SHARDS,
    );
    for (let i = 0; i < SHARDS; i++) {
      const direction = new THREE.Vector3(
        random() * 2 - 1,
        random() * 2 - 1,
        random() * 1.4 - 0.5,
      ).normalize();
      this.shardState.push({
        direction,
        axis: new THREE.Vector3(random() - 0.5, random() - 0.5, random() - 0.5).normalize(),
        speed: 0.8 + random() ** 1.7 * 3.4,
        spin: 4 + random() * 14,
        size: 0.25 + random() ** 2 * 1.5,
      });
      this.shards.setColorAt(i, accent.clone().lerp(white, 0.35 + random() * 0.65));
    }
    this.shards.frustumCulled = false;
    this.shards.visible = false;
    this.scene.add(this.shards);
    this.ring = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: glowTexture(true),
        color: accent.clone().lerp(white, 0.5),
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        opacity: 0,
      }),
    );
    this.scene.add(this.ring);
    this.core = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: glow,
        transparent: true,
        depthWrite: false,
        depthTest: false,
        blending: THREE.AdditiveBlending,
        opacity: 0,
      }),
    );
    this.scene.add(this.core);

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

    // The bloom: the band's colour, brightest in the middle, where the white flash used to be.
    const bloomColour = accent.clone().lerp(new THREE.Color(0xffffff), 0.12);
    this.flash = new THREE.ShaderMaterial({
      uniforms: { opacity: { value: 0 }, colour: { value: bloomColour } },
      vertexShader: `varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`,
      fragmentShader: `varying vec2 vUv; uniform float opacity; uniform vec3 colour;
        void main() {
          float d = length(vUv - 0.5) * 2.0;
          float a = opacity * (0.55 + 0.45 * (1.0 - smoothstep(0.0, 1.3, d)));
          gl_FragColor = vec4(colour, a);
          #include <colorspace_fragment>
        }`,
      transparent: true,
      depthTest: false,
    });
    this.overlay.add(new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.flash));
  }

  /** The scene fills the view. The backdrop picture covers it at its own proportions (2:3), cropped, never stretched. */
  resize(width: number, height: number): void {
    this.viewWidth = width;
    this.viewHeight = height;
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    const distance = CAMERA_Z + 8;
    const planeHeight = 2 * distance * Math.tan(THREE.MathUtils.degToRad(FOV / 2));
    this.backdropMesh.scale.set(planeHeight * (width / height), planeHeight, 1);
    const view = width / height;
    const picture = 2 / 3;
    const cover = this.backdrop.uniforms.cover!.value as THREE.Vector4;
    if (view >= picture) {
      const visible = picture / view;
      cover.set(0, 1 - visible, 1, visible);
    } else {
      const visible = view / picture;
      cover.set((1 - visible) / 2, 0, visible, 1);
    }
  }

  /** 1 shows the backdrop, 0 lets the Reveal show through it. The slab stays where it is. */
  setBackdropFade(fade: number): void {
    this.backdrop.uniforms.fade!.value = fade;
  }

  /** True once the real Card's slab is built: the tunnel waits for it before the burst. */
  get hasCard(): boolean {
    return this.cardBuilt;
  }

  /** Builds the slab around the real Card's image: a thick clear case with bevelled edges, a plain back. */
  setCard(texture: THREE.Texture, width: number, height: number): void {
    if (this.cardBuilt) return;
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.anisotropy = Math.min(4, this.renderer.capabilities.getMaxAnisotropy());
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
    this.card.add(front, back, body);
    this.cardBuilt = true;
  }

  /** Where the tear line sits on screen, as fractions of the view (y from the top). */
  tearLineOnScreen(): { left: number; right: number; y: number } {
    this.pack.updateMatrixWorld();
    this.camera.updateMatrixWorld();
    const project = (x: number) => {
      const point = new THREE.Vector3(x, TEAR_Y, 0).applyMatrix4(this.pack.matrixWorld).project(this.camera);
      return { x: (point.x + 1) / 2, y: (1 - point.y) / 2 };
    };
    const left = project(-PACK_WIDTH / 2);
    const right = project(PACK_WIDTH / 2);
    return { left: left.x, right: right.x, y: (left.y + right.y) / 2 };
  }

  /** A finger or pointer goes down at (x, y), fractions of the view from the top left. */
  pointerDown(x: number, y: number): void {
    if (this.phase !== "idle" || this.autoTraceFromMs !== null) return;
    const line = this.tearLineOnScreen();
    if (Math.abs(y - line.y) < 0.075) {
      this.trace = traceStart((x - line.left) / (line.right - line.left));
      this.peel = { from: this.trace.from, to: this.trace.from };
    } else {
      this.pointerMove(x, y);
    }
  }

  pointerMove(x: number, y: number): void {
    if (this.trace && this.phase === "idle") {
      const line = this.tearLineOnScreen();
      const moved = traceMove(this.trace, (x - line.left) / (line.right - line.left));
      this.trace = moved.trace;
      if (moved.ripped) this.rip();
      return;
    }
    this.tilt.targetX = clamp01(x) * 2 - 1;
    this.tilt.targetY = clamp01(y) * 2 - 1;
  }

  pointerUp(): void {
    this.tilt.targetX = 0;
    this.tilt.targetY = 0;
    if (!this.trace || this.phase !== "idle") return;
    if (traceEnd(this.trace) === "auto") this.ripForPlayer();
    this.trace = null;
  }

  /** Traces the whole line for the Player, then rips (a tap, or the keyboard). */
  ripForPlayer(): void {
    if (this.phase !== "idle" || this.autoTraceFromMs !== null) return;
    this.trace = null;
    this.autoTraceFromMs = this.timeMs;
  }

  /** Jumps to the Card face up. Safe before the first frame. */
  skip(): void {
    this.autoTraceFromMs = null;
    this.trace = null;
    this.rippedAtMs = this.timeMs - RIP_DURATION_MS;
  }

  restart(): void {
    this.rippedAtMs = null;
    this.autoTraceFromMs = null;
    this.trace = null;
    this.peel = { from: 0, to: 0 };
    this.calm = 0;
  }

  private rip(): void {
    if (this.rippedAtMs !== null) return;
    this.rippedAtMs = this.timeMs;
    this.trace = null;
    this.autoTraceFromMs = null;
  }

  /** Advances to `nowMs` (any steady clock) and draws one frame. */
  update(nowMs: number): void {
    // A quarter of a second at most: a slow phone still plays in real time, a pause skips nothing.
    const dt = this.lastMs === null ? 0 : Math.min(MAX_FRAME_S, (nowMs - this.lastMs) / 1000);
    this.lastMs = nowMs;
    this.timeMs += dt * 1000;
    this.seconds += dt;

    if (this.autoTraceFromMs !== null) {
      const traced = (this.timeMs - this.autoTraceFromMs) / AUTO_TRACE_MS;
      this.peel = { from: 0, to: clamp01(traced) };
      if (traced >= 1) this.rip();
    }

    // The tunnel waits for the real Card: pack held, light pulsing, until its slab is built.
    const since = this.rippedAtMs === null ? null : this.timeMs - this.rippedAtMs;
    const played = since === null ? null : heldElapsed(since, this.cardBuilt);
    this.holding = since !== null && played !== null && played < since;
    const clock = phaseAt(played);
    if (clock.phase !== this.phase) {
      this.phase = clock.phase;
      this.onPhase(clock.phase);
    }
    this.drawPack(clock.phase, clock.t, dt);
    this.drawTunnel(clock.phase, clock.t, dt);
    this.drawBurst(clock.phase, clock.t);
    this.drawCard(clock.phase, clock.t);

    const grey = clock.phase === "tunnel" || clock.phase === "burst" ? 0 : 0.85;
    this.backdrop.uniforms.light!.value = lerp(
      this.backdrop.uniforms.light!.value,
      grey,
      1 - Math.exp(-dt * 9),
    );
    this.flash.uniforms.opacity!.value =
      clock.phase === "torn"
        ? smooth(0.7, 1, clock.t)
        : clock.phase === "tunnel"
          ? 1 - smooth(0, 0.2, clock.t)
          : clock.phase === "burst"
            ? smooth(0.6, 1, clock.t)
            : clock.phase === "rise"
              ? 1 - smooth(0, 0.55, clock.t)
              : 0;
    // A small, slow glint: enough to show the foil and the slab are shiny, never a sweep.
    this.sheenLight.position.set(
      Math.sin(this.seconds * 0.4) * 0.9,
      0.7 + Math.cos(this.seconds * 0.31) * 0.35,
      2.6,
    );

    // The studio turns slowly and leans with the finger, so highlights travel over the foil.
    for (const m of [...this.packMaterials, ...this.stripMaterials]) {
      m.envMapRotation.y = this.seconds * 0.45 + this.tilt.x * 1.2;
    }
    this.renderer.clear();
    this.renderer.render(this.scene, this.camera);
    if ((this.flash.uniforms.opacity!.value as number) > 0.001)
      this.renderer.render(this.overlay, this.overlayCamera);
  }

  private drawPack(phase: Phase, t: number, dt: number): void {
    const { pack, strip } = this;
    const whole = phase === "idle";
    const follow = 1 - Math.exp(-dt * 16);
    pack.visible = whole || phase === "torn" || phase === "tunnel" || (phase === "burst" && t < 0.42);
    if (!pack.visible) return;

    // The tear line and the strip above it.
    if (!whole) {
      this.peel.from = lerp(this.peel.from, 0, Math.min(1, follow * 2));
      this.peel.to = lerp(this.peel.to, 1, Math.min(1, follow * 2));
    } else if (this.autoTraceFromMs === null) {
      const traced = this.trace ?? { from: this.peel.from, to: this.peel.from };
      this.peel.from = this.trace ? lerp(this.peel.from, traced.from, follow) : this.peel.from;
      this.peel.to = lerp(this.peel.to, traced.to, follow);
    }
    const width = Math.max(0, this.peel.to - this.peel.from);
    if (this.peel.from !== this.drawnPeel.from || this.peel.to !== this.drawnPeel.to) {
      this.drawnPeel = { from: this.peel.from, to: this.peel.to };
      for (const { sheet, geometry } of this.stripSheets) {
        const position = geometry.getAttribute("position") as THREE.BufferAttribute;
        peelStrip(sheet, this.peel.from, this.peel.to, position.array as Float32Array);
        position.needsUpdate = true;
        geometry.computeVertexNormals();
      }
    }
    this.tearLine.visible = whole;
    this.cutLine.visible = whole && width > 0.004;
    this.cutLine.scale.x = Math.max(0.001, width * PACK_WIDTH * 0.96);
    this.cutLine.position.x = ((this.peel.from + this.peel.to) / 2 - 0.5) * PACK_WIDTH * 0.96;
    const hinting = whole && !this.trace && this.autoTraceFromMs === null && width < 0.01;
    this.hintDot.visible = hinting;
    if (hinting) {
      const sweep = (this.seconds % 1.9) / 1.9;
      this.hintDot.position.set(
        lerp(-0.46, 0.46, easeInOut(sweep / 0.7)),
        TEAR_Y,
        this.tearLine.position.z + 0.004,
      );
      (this.hintDot.material as THREE.SpriteMaterial).opacity =
        smooth(0, 0.1, sweep) * (1 - smooth(0.7, 0.85, sweep));
    }

    // Once torn, the strip comes away: thrown up and toward the viewer, spinning, fading.
    const sinceTear = phase === "torn" ? t * 0.95 : whole ? 0 : 1;
    const away = Math.max(0, sinceTear - 0.1);
    strip.position.set(away * 0.9, away * 2.6 - away * away * 2.2, away * 2.4);
    strip.rotation.set(-away * 5, away * 2.2, away * 3.4);
    for (const material of this.stripMaterials) material.opacity = 1 - smooth(0.25, 0.6, away);
    strip.visible = whole || (phase === "torn" && away < 0.6);

    // Light spills out of the opening.
    const open = phase === "torn" ? t : 0;
    (this.spill.material as THREE.SpriteMaterial).opacity = Math.min(1, open * 2.5);
    this.spill.scale.set(0.5 + 1.9 * easeOut(open), 0.25 + 0.95 * easeOut(open), 1);
    this.spill.visible = open > 0;
    this.spillLight.intensity = open * 14;

    // The pack itself.
    this.calm = lerp(this.calm, this.trace || this.autoTraceFromMs !== null ? 1 : 0, 1 - Math.exp(-dt * 8));
    this.tilt.x = lerp(this.tilt.x, this.tilt.targetX, 1 - Math.exp(-dt * 7));
    this.tilt.y = lerp(this.tilt.y, this.tilt.targetY, 1 - Math.exp(-dt * 7));
    const sway = 1 - this.calm * 0.85;
    const s = this.seconds;
    let glowing = 0.3;
    if (whole) {
      pack.position.set(0, PACK_Y + Math.sin(s * 0.8) * 0.02 * sway, 0);
      pack.rotation.set(
        Math.sin(s * 0.5 + 1) * 0.05 * sway + this.tilt.y * 0.28,
        Math.sin(s * 0.62) * 0.26 * sway + this.tilt.x * 0.55,
        0,
      );
      pack.scale.setScalar(PACK_SCALE);
    } else if (phase === "torn") {
      const shake = t * t * 0.04;
      const kick = Math.sin(clamp01(t * 2.4) * Math.PI);
      pack.position.set(
        Math.sin(s * 61) * shake,
        PACK_Y - kick * 0.05 + Math.cos(s * 53) * shake,
        kick * 0.15,
      );
      pack.rotation.set(-0.2 * kick, pack.rotation.y * (1 - follow), Math.sin(s * 47) * shake * 1.6);
      pack.scale.setScalar(PACK_SCALE * (1 + 0.05 * kick + 0.04 * t));
      glowing = 0.3 + t * 0.6;
    } else if (phase === "tunnel") {
      const settle = 1 - t;
      pack.position.set(Math.sin(s * 2.3) * 0.07, 0.04 + Math.cos(s * 1.9) * 0.06, lerp(-3.2, 0.9, t * t));
      pack.rotation.set(
        Math.sin(t * Math.PI * 3.2) * 0.7 * settle,
        Math.PI * 4 * t ** 0.9,
        Math.sin(t * Math.PI * 2.3 + 1) * 0.5 * settle,
      );
      pack.scale.setScalar(0.62);
      glowing = this.holding ? 0.5 + 0.4 * (0.5 + 0.5 * Math.sin(s * 5)) : 0.35;
    } else {
      const squeeze = Math.sin(clamp01(t / 0.42) * Math.PI);
      pack.position.set(0, 0.04, 0.9);
      pack.rotation.set(0, 0, Math.sin(s * 70) * 0.03);
      pack.scale.set(0.62 * (1 + 0.3 * squeeze), 0.62 * (1 - 0.24 * squeeze), 0.62);
      glowing = lerp(0.35, 4, smooth(0, 0.4, t));
    }
    for (const material of this.packMaterials) material.emissiveIntensity = glowing;
  }

  private drawTunnel(phase: Phase, t: number, dt: number): void {
    const strength =
      phase === "tunnel" ? smooth(0, 0.12, t) : phase === "burst" ? 1 - smooth(0.3, 0.8, t) : 0;
    this.streaks.visible = strength > 0;
    (this.streaks.material as THREE.MeshBasicMaterial).opacity = strength * 0.9;
    (this.tunnelGlow.material as THREE.SpriteMaterial).opacity = strength * 0.55;
    if (strength === 0) return;
    const speed = phase === "tunnel" ? 16 + 34 * t : 50;
    for (let i = 0; i < STREAKS; i++) {
      const streak = this.streakState[i]!;
      streak.z += speed * streak.pace * dt;
      if (streak.z > CAMERA_Z + 4) streak.z -= 62;
      const angle = streak.angle + this.seconds * 0.25;
      this.position.set(Math.cos(angle) * streak.radius, Math.sin(angle) * streak.radius, streak.z);
      this.quaternion.setFromAxisAngle(this.zAxis, angle - Math.PI / 2);
      this.scaling.set(1, 1, streak.length * (1 + speed / 40));
      this.streaks.setMatrixAt(i, this.matrix.compose(this.position, this.quaternion, this.scaling));
    }
    this.streaks.instanceMatrix.needsUpdate = true;
  }

  private drawBurst(phase: Phase, t: number): void {
    const out = phase === "burst" ? clamp01((t - 0.42) / 0.58) : 0;
    this.shards.visible = out > 0;
    this.ring.visible = out > 0;
    const swell = phase === "burst" ? smooth(0.2, 0.5, t) * (1 - smooth(0.5, 1, t)) : 0;
    this.core.visible = swell > 0;
    this.core.position.set(0, 0.04, 1);
    this.core.scale.setScalar(1 + swell * 4.5);
    (this.core.material as THREE.SpriteMaterial).opacity = swell;
    if (out === 0) return;
    const reach = easeOut(out);
    for (let i = 0; i < SHARDS; i++) {
      const shard = this.shardState[i]!;
      this.position.copy(shard.direction).multiplyScalar(shard.speed * reach);
      this.position.y += 0.04;
      this.position.z += 0.9;
      this.quaternion.setFromAxisAngle(shard.axis, shard.spin * out);
      this.scaling.setScalar(shard.size * (1 - out * out));
      this.shards.setMatrixAt(i, this.matrix.compose(this.position, this.quaternion, this.scaling));
    }
    this.shards.instanceMatrix.needsUpdate = true;
    this.ring.position.set(0, 0.04, 0.9);
    this.ring.scale.setScalar(0.5 + reach * 3.6);
    (this.ring.material as THREE.SpriteMaterial).opacity = 1 - out;
  }

  private drawCard(phase: Phase, t: number): void {
    const { card } = this;
    const s = this.seconds;
    card.visible =
      this.cardBuilt && (phase === "rise" || phase === "settle" || phase === "flip" || phase === "done");
    if (!card.visible) return;
    const restY = -0.837;
    const restScale = 0.971;
    const ch = 1 / this.cardAspect;
    // Where the Reveal draws its slab, as the camera sees it: the flip ends exactly there.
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
    if (phase === "rise") {
      card.position.set(0, lerp(-3.4, restY, easeOutBack(t)), 0);
      card.rotation.set(0, Math.PI + (1 - t) * 0.5, 0);
      card.scale.set(restScale, restScale, restScale);
    } else if (phase === "settle") {
      card.position.set(0, restY + Math.sin(s * 0.9) * 0.012, 0);
      card.rotation.set(Math.sin(s * 0.6) * 0.02, Math.PI + Math.sin(s * 0.8) * 0.07, 0);
      card.scale.set(restScale, restScale, restScale);
    } else if (phase === "flip") {
      const turn = easeInOut(t);
      card.position.set(
        lerp(0, target.x, turn),
        lerp(restY, target.y, turn),
        lerp(0, targetZ, turn) + Math.sin(turn * Math.PI) * 0.6,
      );
      card.rotation.set(Math.sin(turn * Math.PI) * -0.18, Math.PI * (1 + turn), 0);
      card.scale.set(
        lerp(restScale, target.width, turn),
        lerp(restScale, targetScaleY, turn),
        lerp(restScale, target.width, turn),
      );
      glass = 1 - smooth(0.72, 1, turn);
    } else {
      card.position.set(target.x, target.y, targetZ);
      card.rotation.set(0, 0, 0);
      card.scale.set(target.width, targetScaleY, target.width);
      glass = 0;
    }
    // The case melts into the picture of it at the very end, so the last frame is the Reveal's slab and nothing else.
    this.glass.opacity = 0.24 * glass;
    this.glass.envMapIntensity = 2.4 * glass;
    this.glass.visible = glass > 0.001;
  }

  /** Frees everything the scene made or was given. The host frees the renderer. */
  dispose(): void {
    for (const root of [this.scene, this.overlay]) {
      root.traverse((object) => {
        const mesh = object as THREE.Mesh;
        mesh.geometry?.dispose();
        for (const material of [mesh.material].flat()) {
          if (!material) continue;
          const maps = material as {
            map?: THREE.Texture | null;
            emissiveMap?: THREE.Texture | null;
          };
          maps.map?.dispose();
          maps.emissiveMap?.dispose();
          material.dispose();
        }
      });
    }
    (this.backdrop.uniforms.map!.value as THREE.Texture).dispose();
    this.environment.dispose();
    for (const t of this.foilMaps) t.dispose();
    this.glass.dispose();
  }
}

/**
 * The slab's back, as seen through clear plastic: a faintly tinted case with bright rims, the label's reverse as a pale
 * translucent strip, and the Card's own back as a dark panel with one ring in the band's colour. Transparent canvas.
 */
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
