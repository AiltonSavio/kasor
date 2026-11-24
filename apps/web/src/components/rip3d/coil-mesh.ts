import * as THREE from "three";
import { drawTape, RING, RING_COLOURS, TAPE_ASPECT } from "@/lib/rip3d/ring";

const SEGMENTS = 192;

/**
 * The ticker ribbon as one band in the scene: a coil round the pack that tightens and opens out, and, with its turns down to one
 * and its climb gone, the ring that crowns the slab. Its outside carries the prices; where its back faces the viewer it is a
 * plain darker band, never mirrored text. Depth testing makes it pass behind and in front of what it circles.
 */
export class CoilMesh {
  readonly group = new THREE.Group();
  private readonly geometry = new THREE.BufferGeometry();
  private readonly positions = new Float32Array((SEGMENTS + 1) * 2 * 3);
  private readonly uvs = new Float32Array((SEGMENTS + 1) * 2 * 2);
  private readonly materials: THREE.MeshBasicMaterial[] = [];
  private readonly texture: THREE.CanvasTexture;
  private readonly canvas = document.createElement("canvas");
  private text = "";

  constructor(private readonly font: string) {
    const tape = drawTape("", font, this.canvas);
    this.texture = new THREE.CanvasTexture(tape.canvas);
    this.texture.colorSpace = THREE.SRGBColorSpace;
    this.texture.anisotropy = 4;
    this.texture.wrapS = THREE.RepeatWrapping;
    const index: number[] = [];
    for (let i = 0; i < SEGMENTS; i++) {
      const b = i * 2;
      // The band runs clockwise seen from above, so the outside reads left to right; wound so the outside faces away from the axis.
      index.push(b, b + 2, b + 1, b + 1, b + 2, b + 3);
    }
    this.geometry.setAttribute("position", new THREE.BufferAttribute(this.positions, 3));
    this.geometry.setAttribute("uv", new THREE.BufferAttribute(this.uvs, 2));
    this.geometry.setIndex(index);
    const outside = new THREE.MeshBasicMaterial({
      map: this.texture,
      transparent: true,
      side: THREE.FrontSide,
    });
    const inside = new THREE.MeshBasicMaterial({
      color: new THREE.Color(RING_COLOURS.inside),
      transparent: true,
      side: THREE.BackSide,
    });
    this.materials.push(outside, inside);
    for (const m of this.materials) {
      const mesh = new THREE.Mesh(this.geometry, m);
      mesh.frustumCulled = false;
      mesh.renderOrder = 2;
      this.group.add(mesh);
    }
    this.group.rotation.set(RING.tiltX, 0, RING.tiltZ, "XZY");
    this.group.visible = false;
  }

  /** The line the band carries: redrawn in place when it changes (the prices move). */
  setText(text: string): void {
    if (text === this.text) return;
    this.text = text;
    drawTape(text, this.font, this.canvas);
    this.texture.needsUpdate = true;
  }

  /**
   * `centre` in scene units; `radius` the coil's; `turns` how many times it goes round; `span` how far it climbs end to end
   * (0 for the ring); `spin` the orbit angle; `alpha` how much of it shows. The band is as tall as the tape's proportions make
   * it for that radius, so the lettering is never stretched.
   */
  update(
    centre: THREE.Vector3,
    radius: number,
    turns: number,
    span: number,
    spin: number,
    alpha: number,
  ): void {
    this.group.visible = alpha > 0.004;
    if (!this.group.visible) return;
    this.group.position.copy(centre);
    const half = (Math.PI * radius) / TAPE_ASPECT;
    for (let i = 0; i <= SEGMENTS; i++) {
      const u = i / SEGMENTS;
      const theta = spin - u * turns * Math.PI * 2;
      const x = Math.cos(theta) * radius;
      const z = Math.sin(theta) * radius;
      const y = (u - 0.5) * span;
      this.positions.set([x, y - half, z, x, y + half, z], i * 6);
      this.uvs.set([u * turns, 0, u * turns, 1], i * 4);
    }
    (this.geometry.getAttribute("position") as THREE.BufferAttribute).needsUpdate = true;
    (this.geometry.getAttribute("uv") as THREE.BufferAttribute).needsUpdate = true;
    for (const m of this.materials) m.opacity = alpha;
  }

  dispose(): void {
    this.geometry.dispose();
    for (const m of this.materials) m.dispose();
    this.texture.dispose();
  }
}
