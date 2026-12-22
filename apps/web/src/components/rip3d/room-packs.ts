import * as THREE from "three";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import { burstAt } from "@/lib/rip3d/burst";
import { CAMERA, type Rect, slabTarget } from "@/lib/rip3d/handover";
import { buildGrid, POUCH, type PouchState, restState, stripPositions, writeSheet } from "@/lib/rip3d/pouch";
import { HOLD_AT_MS } from "@/lib/rip3d/timeline";
import { FoilBurst } from "./foil-burst";
import { foilMaterial } from "./pack-mesh";
import { embossTexture, glowTexture, sheetMesh } from "./rip-scene";

export { createRenderer, loadTexture } from "./entry";

/** How long a Pack shakes, harder and harder, before it bursts. */
export const STRAIN_MS = 1200;
const ROWS = 28;
const STRIP_ROWS = 4;
const MAX_FRAME_MS = 250;

const smooth = (from: number, to: number, x: number) => {
  const k = Math.min(1, Math.max(0, (x - from) / (to - from)));
  return k * k * (3 - 2 * k);
};
const refresh = (mesh: THREE.Mesh) => {
  (mesh.geometry.getAttribute("position") as THREE.BufferAttribute).needsUpdate = true;
  mesh.geometry.computeVertexNormals();
};

/** One closed Pack that shakes in place and bursts: the normal rip's foil, without its tear, its Card or its stage. */
class RoomPack {
  readonly group = new THREE.Group();
  private readonly body = new THREE.Group();
  private readonly frontGrid = buildGrid(POUCH.cols, ROWS, 0, POUCH.tearV, false);
  private readonly backGrid = buildGrid(POUCH.cols, ROWS, 0, POUCH.tearV, true);
  private readonly front: ReturnType<typeof sheetMesh>;
  private readonly back: ReturnType<typeof sheetMesh>;
  private readonly foil: THREE.MeshStandardMaterial[];
  readonly fragments: FoilBurst;
  private readonly glow: THREE.Sprite;
  private straining?: number;
  private away = false;
  burst = false;
  gone = false;

  constructor(
    face: THREE.Texture,
    accent: THREE.Color,
    environment: THREE.Texture,
    emboss: THREE.Texture,
    glow: THREE.Texture,
    private readonly turn: number,
  ) {
    const ink = foilMaterial(face);
    const lining = foilMaterial(face);
    lining.color.setScalar(0.45);
    const seal = foilMaterial(face);
    seal.side = THREE.DoubleSide;
    this.foil = [ink, lining, seal];
    for (const material of this.foil) {
      material.envMap = environment;
      material.bumpMap = emboss;
    }
    this.front = sheetMesh(this.frontGrid, ink);
    this.back = sheetMesh(this.backGrid, lining);
    const strip = sheetMesh(buildGrid(POUCH.cols, STRIP_ROWS, POUCH.tearV, 1, false), seal);
    stripPositions(POUCH.cols, STRIP_ROWS, "left", 0, 0, strip.positions);
    refresh(strip.mesh);
    this.body.add(this.front.mesh, this.back.mesh, strip.mesh);
    this.fragments = new FoilBurst(ink, environment);
    this.glow = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: glow,
        color: accent.clone().lerp(new THREE.Color(0xfff4dc), 0.42),
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        opacity: 0,
      }),
    );
    this.glow.position.z = -0.25;
    this.group.add(this.body, this.fragments.group, this.glow);
    this.write(restState(0));
  }

  private write(state: PouchState) {
    writeSheet(this.frontGrid, 1, state, this.front.positions);
    writeSheet(this.backGrid, -1, state, this.back.positions);
    refresh(this.front.mesh);
    refresh(this.back.mesh);
  }

  open() {
    this.straining ??= 0;
  }

  /** The page shows this one itself: its Card was out before, or its price was paid back. */
  leave() {
    this.away = true;
  }

  update(ms: number, dt: number) {
    if (this.straining !== undefined) this.straining += dt;
    const since = this.straining ?? 0;
    const flight = burstAt(this.straining === undefined ? 0 : HOLD_AT_MS + 1 + since - STRAIN_MS);
    this.burst = flight.started;
    this.gone = this.away || flight.progress >= 1;
    this.group.visible = !this.gone;
    if (this.gone) return;

    const strain = this.burst ? 0 : smooth(0, STRAIN_MS * 0.85, since);
    const seconds = ms / 1000 + this.turn * 0.37;
    // A waiting Pack stirs now and then; one with its Card in shakes until the foil gives.
    const stir = this.straining === undefined ? smooth(0.72, 1, Math.sin(seconds * 2.6)) : 0;
    const shake = 0.012 * stir + 0.05 * strain;
    this.body.visible = !this.burst;
    if (this.body.visible) this.write({ ...restState(seconds), breathe: 1 + 1.6 * strain });
    this.fragments.update(flight);
    this.group.rotation.set(
      0.05 * Math.sin(seconds * 0.9),
      this.turn * 0.1 + 0.07 * Math.sin(seconds * 0.7) + 0.08 * strain * Math.sin(seconds * 29),
      shake * Math.sin(seconds * 38),
    );
    this.body.position.set(
      shake * 0.5 * Math.sin(seconds * 53),
      shake * 0.4 * Math.sin(seconds * 47),
      0.12 * strain,
    );
    this.body.scale.setScalar(1 + 0.06 * strain);
    for (const material of this.foil) {
      material.emissiveIntensity = 0.32 + 0.3 * strain;
      material.envMapRotation.y = seconds * 0.45;
    }
    this.glow.scale.setScalar(1.9 + 3.1 * flight.progress);
    this.glow.material.opacity = 0.5 * strain + flight.light;
  }
}

/** Both Packs of a room in one canvas over the page, each drawn exactly where the page has it. */
export class RoomPacks {
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.PerspectiveCamera(CAMERA.fov, 1, 0.1, 60);
  private readonly packs: RoomPack[];
  private readonly shared: THREE.Texture[];
  private last?: number;
  private ms = 0;
  private view = { width: 1, height: 1 };

  constructor(
    private readonly renderer: THREE.WebGLRenderer,
    faces: { face: THREE.Texture; accent: string }[],
  ) {
    renderer.setClearColor(0x000000, 0);
    this.camera.position.z = CAMERA.z;
    const pmrem = new THREE.PMREMGenerator(renderer);
    const environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    pmrem.dispose();
    const emboss = embossTexture();
    const glow = glowTexture(false);
    this.shared = [environment, emboss, glow];
    this.scene.add(new THREE.AmbientLight(0xffffff, 0.5));
    const key = new THREE.DirectionalLight(0xffffff, 1.7);
    key.position.set(-1.6, 2.6, 4);
    this.scene.add(key);
    this.packs = faces.map(({ face, accent }, i) => {
      face.colorSpace = THREE.SRGBColorSpace;
      return new RoomPack(face, new THREE.Color(accent), environment, emboss, glow, i ? -1 : 1);
    });
    for (const { group } of this.packs) this.scene.add(group);
  }

  /** Compiles every material before a Pack is due, so the burst does not stall a phone. */
  async warm() {
    const pieces = this.packs.map(({ fragments }) => fragments.group);
    const show = (visible: boolean) => {
      for (const group of pieces) group.visible = visible;
    };
    show(true);
    const compiled = this.renderer.compileAsync(this.scene, this.camera);
    show(false);
    await compiled;
    // Drawn once in a corner pixel: the pieces' buffers and pictures are uploaded now, not at the burst.
    show(true);
    this.renderer.setScissorTest(true);
    this.renderer.setScissor(0, 0, 1, 1);
    this.renderer.render(this.scene, this.camera);
    this.renderer.setScissorTest(false);
    show(false);
  }

  resize(width: number, height: number) {
    this.view = { width, height };
    this.renderer.setSize(width, height, false);
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
  }

  /** Where the page has this Pack, in window pixels. */
  place(i: number, rect: Rect) {
    const at = slabTarget(rect, this.view);
    this.packs[i].group.position.set(at.x, at.y, 0);
    this.packs[i].group.scale.setScalar(at.width / POUCH.width);
  }

  open(i: number) {
    this.packs[i].open();
  }

  leave(i: number) {
    this.packs[i].leave();
  }

  /** Draws a frame and says which Packs have burst, and which have left the screen. */
  update(now: number): { burst: boolean; gone: boolean }[] {
    const dt = this.last === undefined ? 0 : Math.min(MAX_FRAME_MS, now - this.last);
    this.last = now;
    this.ms += dt;
    for (const pack of this.packs) pack.update(this.ms, dt);
    this.renderer.render(this.scene, this.camera);
    return this.packs.map(({ burst, gone }) => ({ burst, gone }));
  }

  dispose() {
    this.scene.traverse((object) => {
      const { geometry, material } = object as THREE.Mesh;
      geometry?.dispose();
      for (const each of [material].flat()) {
        (each as THREE.MeshStandardMaterial | undefined)?.map?.dispose();
        each?.dispose();
      }
    });
    for (const texture of this.shared) texture.dispose();
  }
}
