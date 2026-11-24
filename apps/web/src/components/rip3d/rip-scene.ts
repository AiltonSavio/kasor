import * as THREE from "three";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import { COIL_TIMES, coilMotion, coilSpin, packLeft, packSpin, SLAB_STARTS_MS } from "@/lib/rip3d/coil";
import { CAMERA, type Rect, slabTarget } from "@/lib/rip3d/handover";
import {
  buildGrid,
  type Grid,
  POUCH,
  type PouchState,
  recoilAt,
  restState,
  stripFall,
  stripPositions,
  TEAR_Y,
  writeSheet,
} from "@/lib/rip3d/pouch";
import { RING, ringAngle } from "@/lib/rip3d/ring";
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
import { heldElapsed, type Phase, phaseAt } from "@/lib/rip3d/timeline";
import { CoilMesh } from "./coil-mesh";
import { foilMaterial } from "./pack-mesh";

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
  /** The clock the ticker ring turns on, in ms; the Reveal's ring uses the same one, so the two agree at the hand-over. */
  getRingTime?: () => number;
  /** The page's font family, for the lettering on the ring. */
  font?: string;
  /** The prices the ring carries, read every frame (they refresh while it is on screen). */
  getRingText?: () => string;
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
const MAX_FRAME_S = 0.25;
const MOTES = 26;
const SHARDS = 36;
const PACK_HEIGHT_WORLD = POUCH.height * 1.21 * 0.95;
const COLS = 28;
const ROWS = 44;
const STRIP_COLS = 56;
const STRIP_ROWS = 4;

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
const easeOut = (t: number) => 1 - (1 - clamp01(t)) ** 3;
const easeOutBack = (t: number) => {
  const k = clamp01(t) - 1;
  return 1 + 2.2 * k * k * k + 1.2 * k * k;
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

/** One deformable sheet of the pouch: a grid whose vertices are rewritten every frame. */
function sheetMesh(grid: Grid, material: THREE.Material): { mesh: THREE.Mesh; positions: Float32Array } {
  const geometry = new THREE.BufferGeometry();
  const n = (grid.cols + 1) * (grid.rows + 1);
  const positions = new Float32Array(n * 3);
  const attribute = new THREE.BufferAttribute(positions, 3);
  attribute.setUsage(THREE.DynamicDrawUsage);
  geometry.setAttribute("position", attribute);
  geometry.setAttribute("uv", new THREE.BufferAttribute(grid.uvs, 2));
  geometry.setIndex(new THREE.BufferAttribute(grid.indices, 1));
  const mesh = new THREE.Mesh(geometry, material);
  mesh.frustumCulled = false;
  return { mesh, positions };
}

/**
 * The Rip: a soft foil pouch the Player unzips with a finger, the light building inside it, the slab pushing out through its
 * mouth as it stretches, goes slack and drops away, and the slab turning onto the Reveal's own. The host owns the canvas,
 * the clock and the gestures; this owns everything pulledUp in 3D.
 */
export class RipScene {
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  private readonly camera: THREE.PerspectiveCamera;
  private readonly overlay = new THREE.Scene();
  private readonly overlayCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private readonly flash: THREE.ShaderMaterial;
  private readonly onPhase: (phase: Phase) => void;
  private readonly getSlabRect: () => Rect | undefined;
  private readonly getRingTime: () => number;
  private readonly getRingText: () => string;
  private readonly coil: CoilMesh;
  private readonly shards: THREE.InstancedMesh;
  private readonly shardState: {
    dir: THREE.Vector3;
    axis: THREE.Vector3;
    speed: number;
    spin: number;
    size: number;
  }[] = [];
  private shardsFrom: number | null = null;
  private readonly shardOrigin = new THREE.Vector3();
  private coilSpinAngle = 0;
  private packYaw = 0;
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
  private readonly seam: THREE.Sprite;
  private readonly hintDot: THREE.Sprite;
  private readonly spill: THREE.Sprite;
  private readonly spillLight: THREE.PointLight;
  private readonly motes: THREE.Points;
  private readonly moteMaterial: THREE.ShaderMaterial;
  private readonly card = new THREE.Group();
  private readonly environment: THREE.Texture;
  private readonly glass: THREE.MeshStandardMaterial;
  private readonly raycaster = new THREE.Raycaster();
  private foilMaps: THREE.Texture[] = [];

  private cardBuilt = false;
  private cardAspect = 0.6875;
  private holding = false;
  private viewWidth = 1;
  private viewHeight = 1;
  private lastMs: number | null = null;
  /** The scene's own clock: it only advances while frames are pulledUp, a little at a time. */
  private timeMs = 0;
  private seconds = 0;
  private rippedAtMs: number | null = null;
  private phase: Phase = "idle";
  private tear: TearControl = idleTear();
  private finger: { u: number; v: number; press: number } | undefined;
  private fingerPress = 0;
  private tilt = { x: 0, y: 0, targetX: 0, targetY: 0 };

  constructor(options: RipSceneOptions) {
    this.renderer = options.renderer;
    this.onPhase = options.onPhase ?? (() => {});
    this.getSlabRect = options.getSlabRect ?? (() => undefined);
    this.getRingTime = options.getRingTime ?? (() => this.timeMs);
    this.getRingText = options.getRingText ?? (() => "");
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
      },
      vertexShader: `varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
      fragmentShader: `uniform vec3 glow; uniform vec2 centre; uniform float radius; uniform float aspect; uniform float swell; uniform float fade; varying vec2 vUv;
        void main() {
          vec2 p = (vUv - centre) * vec2(aspect, 1.0);
          float d = length(p) / radius;
          float a = d < 0.55 ? mix(0.5, 0.16, d / 0.55) : mix(0.16, 0.0, clamp((d - 0.55) / 0.45, 0.0, 1.0));
          gl_FragColor = vec4(glow, min(1.0, a * swell) * fade);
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
      m.onBeforeCompile = (shader) => {
        shader.fragmentShader = shader.fragmentShader.replace(
          "#include <opaque_fragment>",
          `float rim = pow(1.0 - abs(dot(normalize(vNormal), normalize(vViewPosition))), 2.2);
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
    this.hintDot = sprite(0, 0.16);
    this.seam = sprite(0, 0.3, accent.clone().lerp(new THREE.Color(0xffffff), 0.5).getHex());
    this.seam.renderOrder = 5;
    this.spill = sprite(0, 1, accent.clone().lerp(new THREE.Color(0xffffff), 0.25).getHex());
    this.spill.material.depthTest = false;
    this.spill.renderOrder = 5;
    this.spill.position.set(0, TEAR_Y + 0.03, 0.12);
    this.spillLight = new THREE.PointLight(accent.clone().lerp(new THREE.Color(0xffffff), 0.15), 0, 4, 1.4);
    this.spillLight.position.set(0, TEAR_Y + 0.1, 0.5);
    this.pack.add(this.hintDot, this.seam, this.spill, this.spillLight);
    this.pack.position.set(0, PACK_Y, 0);
    this.pack.scale.setScalar(PACK_SCALE);
    this.scene.add(this.pack);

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

    this.coil = new CoilMesh(options.font ?? "system-ui, sans-serif");
    this.scene.add(this.coil.group);

    // The pack breaks into foil and light at the bloom: a few fragments, dark foil and silver and the band's colour.
    const shardGeometry = new THREE.BufferGeometry();
    shardGeometry.setAttribute(
      "position",
      new THREE.BufferAttribute(new Float32Array([0, 0.09, 0, -0.05, -0.05, 0, 0.06, -0.03, 0]), 3),
    );
    this.shards = new THREE.InstancedMesh(
      shardGeometry,
      new THREE.MeshBasicMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide }),
      SHARDS,
    );
    const foilColours = [
      new THREE.Color(0x1b1b1e),
      new THREE.Color(0xc9ccd1),
      accent.clone(),
      accent.clone().lerp(new THREE.Color(0xffffff), 0.5),
    ];
    let seed = 7;
    const rand = () => {
      seed = (seed * 1664525 + 1013904223) % 4294967296;
      return seed / 4294967296;
    };
    for (let i = 0; i < SHARDS; i++) {
      this.shardState.push({
        dir: new THREE.Vector3(rand() * 2 - 1, rand() * 2 - 0.6, rand() * 1.2 - 0.3).normalize(),
        axis: new THREE.Vector3(rand() - 0.5, rand() - 0.5, rand() - 0.5).normalize(),
        speed: 0.6 + rand() ** 1.5 * 1.8,
        spin: 3 + rand() * 9,
        size: 0.6 + rand() * 1.1,
      });
      this.shards.setColorAt(i, foilColours[i % foilColours.length] as THREE.Color);
    }
    this.shards.frustumCulled = false;
    this.shards.visible = false;
    this.scene.add(this.shards);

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

    // The bloom: one restrained moment in the band's colour as the slab pushes out.
    const bloomColour = accent.clone().lerp(new THREE.Color(0xffffff), 0.1);
    this.flash = new THREE.ShaderMaterial({
      uniforms: { opacity: { value: 0 }, colour: { value: bloomColour } },
      vertexShader: `varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`,
      fragmentShader: `varying vec2 vUv; uniform float opacity; uniform vec3 colour;
        void main() {
          float d = length(vUv - 0.5) * 2.0;
          float a = opacity * (1.0 - smoothstep(0.0, 1.1, d));
          gl_FragColor = vec4(colour, a);
          #include <colorspace_fragment>
        }`,
      transparent: true,
      depthTest: false,
    });
    this.overlay.add(new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.flash));
    this.resize(options.width, options.height);
    this.writePouch(restState(0));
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

  /** 1 shows the backdrop, 0 lets the Reveal show through it. The slab stays where it is. */
  setBackdropFade(fade: number): void {
    this.backdrop.uniforms.fade!.value = fade;
  }

  /** True once the real Card's slab is built: the light waits for it before the slab pushes out. */
  get hasCard(): boolean {
    return this.cardBuilt;
  }

  /** How far along the seal the tear is, 0 to 1: what is visibly torn under the finger. */
  get tearFront(): number {
    return this.tear.front;
  }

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
    if (this.rippedAtMs !== null || this.tear.mode === "finish") return;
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
    if (this.tear.mode === "drag") this.tear = letGo(this.tear);
  }

  /** Tears the whole seal for the Player (a tap, or the keyboard). */
  ripForPlayer(): void {
    if (this.rippedAtMs !== null || this.tear.mode === "finish") return;
    this.tear = tap();
  }

  /** Jumps to the Card face up. Safe before the first frame. */
  skip(): void {
    this.tear = { ...this.tear, front: 1, target: 1, mode: "finish" };
    this.rippedAtMs = this.timeMs - 5500;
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
    // The light waits for the real Card: pouch held open and swelling, until the slab is built.
    const since = this.rippedAtMs === null ? null : this.timeMs - this.rippedAtMs;
    const played = since === null ? null : heldElapsed(since, this.cardBuilt);
    this.holding = since !== null && played !== null && played < since;
    const clock = phaseAt(played);
    if (clock.phase !== this.phase) {
      this.phase = clock.phase;
      this.onPhase(clock.phase);
    }
    const e = played ?? 0;
    this.drawPouch(clock.phase, e, dt, since ?? 0);
    this.drawStage(e, dt);
    this.drawCard(clock.phase, clock.t, e);
    this.drawRing(e, dt);

    // One restrained bloom, as the slab pushes out.
    this.flash.uniforms.opacity!.value =
      clock.phase === "burst" ? 0.3 * Math.sin(Math.PI * clamp01(clock.t)) : 0;

    // The studio turns slowly and leans with the finger, so highlights travel over the foil.
    for (const m of [...this.packMaterials, this.stripMaterial]) {
      m.envMapRotation.y = this.seconds * 0.45 + this.tilt.x * 1.2;
    }
    this.renderer.clear();
    this.renderer.render(this.scene, this.camera);
    if ((this.flash.uniforms.opacity!.value as number) > 0.001)
      this.renderer.render(this.overlay, this.overlayCamera);
  }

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
    s.squeeze = smooth(900, 2200, e);
    s.breathe = 1 - smooth(800, 1500, e);
    return s;
  }

  private drawPouch(phase: Phase, e: number, dt: number, sinceMs: number): void {
    const { pack } = this;
    const torn = this.rippedAtMs !== null;
    const whole = phase === "idle";
    this.fingerPress = lerp(this.fingerPress, this.finger ? 1 : 0, 1 - Math.exp(-dt * 14));
    this.tilt.x = lerp(this.tilt.x, this.tilt.targetX, 1 - Math.exp(-dt * 7));
    this.tilt.y = lerp(this.tilt.y, this.tilt.targetY, 1 - Math.exp(-dt * 7));
    const left = torn ? packLeft(e) : 1;
    pack.visible = left > 0.002;
    if (!pack.visible) return;

    const state = this.pouchState(e, torn);
    this.writePouch(state);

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

    // Where the seal is splitting, a thread of light shows; once open, a little light shows in the mouth until the pack is gone.
    const seamX = (this.tear.side === "left" ? this.tear.front - 0.5 : 0.5 - this.tear.front) * POUCH.width;
    this.seam.position.set(seamX, TEAR_Y + 0.02, 0.05);
    (this.seam.material as THREE.SpriteMaterial).opacity = torn
      ? 0
      : 0.7 * smooth(0.02, 0.15, this.tear.front);
    const open = torn ? smooth(0, 500, e) * left : 0;
    (this.spill.material as THREE.SpriteMaterial).opacity = 0.5 * open;
    this.spill.scale.set(1.1, 0.55, 1);
    this.spill.visible = open > 0.01;
    this.spillLight.intensity = 5 * open;

    // A hint dot sweeps the seal while nothing has begun.
    const hinting = whole && this.tear.mode === "idle" && !this.finger;
    this.hintDot.visible = hinting;
    if (hinting) {
      const sweep = (this.seconds % 2.2) / 2.2;
      this.hintDot.position.set(lerp(-0.46, 0.46, easeInOut(sweep / 0.7)), TEAR_Y + 0.01, 0.07);
      (this.hintDot.material as THREE.SpriteMaterial).opacity =
        smooth(0, 0.1, sweep) * (1 - smooth(0.7, 0.85, sweep)) * 0.8;
    }

    // Alive through motion, not swelling: it floats, shivers in anticipation when touched, leans to the finger, kicks as the
    // strip comes off, then is pulledUp up into the ribbon, spinning faster, and is gone at the bloom.
    const s = this.seconds;
    const dragging = this.tear.mode === "drag" || (!torn && this.tear.front > 0);
    const side = this.tear.side === "left" ? -1 : 1;
    const leanX = this.finger ? this.tilt.x : 0;
    const shiver = this.fingerPress * 0.006 * Math.sin(s * 47);
    const pulledUp = torn ? smooth(900, 2300, e) : 0;
    this.packYaw += torn ? packSpin(e) * dt : 0;
    pack.position.set(
      0.03 * leanX + shiver + (torn ? 0.01 * Math.sin(s * 61) * smooth(900, 2200, e) : 0),
      PACK_Y + Math.sin(s * 0.8) * 0.02 + (torn ? 0.05 * state.recoil : 0) + 0.55 * pulledUp,
      0.12 * this.fingerPress + 0.25 * smooth(0, 700, e),
    );
    pack.rotation.set(
      Math.sin(s * 0.5 + 1) * 0.03 + this.tilt.y * 0.14 - 0.1 * this.fingerPress,
      Math.sin(s * 0.62) * 0.07 * (1 - pulledUp) + this.tilt.x * 0.3 + this.packYaw,
      (dragging ? side * 0.07 * this.tear.front : 0) + (torn ? 0.06 * state.recoil : 0),
    );
    pack.scale.setScalar(PACK_SCALE * (1 - 0.25 * state.squeeze) * left ** 0.7);
    for (const m of this.packMaterials) m.emissiveIntensity = 0.3 + 0.35 * state.squeeze * left;
  }

  /** The stage: the glow swells a little with the light, a few motes drift, the fragments fly at the bloom. */
  private drawStage(e: number, dt: number): void {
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

    // The fragments: thrown out from where the pack was, turning, gone in under a second.
    if (this.rippedAtMs !== null && e >= 2300 && this.shardsFrom === null) {
      this.shardsFrom = e;
      this.shardOrigin.copy(this.pack.position);
    }
    const out = this.shardsFrom === null ? 0 : clamp01((e - this.shardsFrom) / 900);
    this.shards.visible = this.shardsFrom !== null && out < 1;
    if (this.shards.visible) {
      const reach = easeOut(out);
      const m = new THREE.Matrix4();
      const q = new THREE.Quaternion();
      const p = new THREE.Vector3();
      const sc = new THREE.Vector3();
      for (let i = 0; i < SHARDS; i++) {
        const st = this.shardState[i]!;
        p.copy(st.dir)
          .multiplyScalar(st.speed * reach)
          .add(this.shardOrigin);
        q.setFromAxisAngle(st.axis, st.spin * out);
        sc.setScalar(st.size * (1 - out * out) * 0.8);
        this.shards.setMatrixAt(i, m.compose(p, q, sc));
      }
      this.shards.instanceMatrix.needsUpdate = true;
      (this.shards.material as THREE.MeshBasicMaterial).opacity = 1 - smooth(0.4, 1, out);
    }
    void dt;
  }

  private drawCard(phase: Phase, t: number, e: number): void {
    const { card } = this;
    const s = this.seconds;
    card.visible =
      this.cardBuilt && (phase === "rise" || phase === "settle" || phase === "flip" || phase === "done");
    if (!card.visible) return;
    const restPos = new THREE.Vector3(0, -0.3, 0.2);
    const restScale = 0.97;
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
    if (phase === "rise") {
      // After a held beat with only the ribbon and the glow, the slab rises from below, back first.
      const k = clamp01((e - SLAB_STARTS_MS) / (3900 - SLAB_STARTS_MS));
      card.position.set(0, lerp(-3.4, restPos.y, easeOutBack(k)), restPos.z);
      card.rotation.set(0, Math.PI + (1 - k) * 0.5, 0);
      card.scale.set(restScale, restScale, restScale);
    } else if (phase === "settle") {
      card.position.set(restPos.x, restPos.y + Math.sin(s * 0.9) * 0.012, restPos.z);
      card.rotation.set(Math.sin(s * 0.6) * 0.02, Math.PI + Math.sin(s * 0.8) * 0.07, 0);
      card.scale.set(restScale, restScale, restScale);
    } else if (phase === "flip") {
      const turn = easeInOut(t);
      card.position.set(
        lerp(restPos.x, target.x, turn),
        lerp(restPos.y, target.y, turn),
        lerp(restPos.z, targetZ, turn) + Math.sin(turn * Math.PI) * 0.6,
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
    void t;
  }

  /** The ribbon coils round the pack, tightens as it is pulledUp up, opens out, and ends as a crown round the slab's top. */
  private drawRing(e: number, dt: number): void {
    this.coil.setText(this.getRingText());
    if (this.rippedAtMs === null) {
      this.coil.update(this.pack.position, 1, 1, 0, 0, 0);
      return;
    }
    const m = coilMotion(e);
    const left = packLeft(e);
    // Spin: its own acceleration while coiled, then eased onto the shared clock the Reveal's ring turns on.
    this.coilSpinAngle += coilSpin(this.holding ? Math.min(e, COIL_TIMES.tightenTo) : e) * dt;
    const target = ringAngle(this.getRingTime());
    const wrap =
      ((((target - this.coilSpinAngle + Math.PI) % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2)) - Math.PI;
    const spin = this.coilSpinAngle + wrap * m.crown;
    const centre = new THREE.Vector3(this.pack.position.x, PACK_Y + 0.55 * smooth(900, 2300, e), 0);
    let radius = m.radius;
    let span = PACK_HEIGHT_WORLD * (0.55 + 0.45 * left);
    let turns = m.turns;
    if (this.cardBuilt && this.card.visible && m.crown > 0) {
      const slabWidth = this.card.scale.x;
      const slabHeight = this.card.scale.y / this.cardAspect;
      const crown = new THREE.Vector3(
        this.card.position.x,
        this.card.position.y + (0.5 - RING.centreY) * slabHeight,
        this.card.position.z + ART_Z * slabWidth,
      );
      centre.lerp(crown, m.crown);
      radius = lerp(radius, RING.radius * slabWidth, m.crown);
      span = lerp(span, 0, m.crown);
      turns = lerp(turns, 1, m.crown);
    }
    this.coil.update(centre, radius, turns, span, spin, m.alpha);
  }

  /** Frees everything the scene made or was given. The host frees the renderer. */
  dispose(): void {
    for (const root of [this.scene, this.overlay]) {
      root.traverse((object) => {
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
    }
    this.environment.dispose();
    for (const t of this.foilMaps) t.dispose();
    this.glass.dispose();
    this.coil.dispose();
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
