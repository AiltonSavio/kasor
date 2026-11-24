import * as THREE from "three";
import { drawTape, RING_COLOURS, TAPE_ASPECT } from "@/lib/rip3d/ring";
import { COIL, halfBand, type Winding, windingPoint } from "@/lib/rip3d/winding";

/** One strip of ticker tape, with a printed outside and an unprinted reverse. */
export class RibbonMesh {
  readonly group = new THREE.Group();
  private readonly geometry = new THREE.BufferGeometry();
  private readonly segments = 200;
  private readonly positions = new THREE.BufferAttribute(new Float32Array((this.segments + 1) * 6), 3);
  private readonly uvs = new THREE.BufferAttribute(new Float32Array((this.segments + 1) * 4), 2);
  private readonly canvas = document.createElement("canvas");
  private readonly texture: THREE.CanvasTexture;
  private text = "";

  constructor(private readonly font: string) {
    drawTape("", font, this.canvas);
    this.texture = new THREE.CanvasTexture(this.canvas);
    this.texture.colorSpace = THREE.SRGBColorSpace;
    this.texture.anisotropy = 4;
    this.texture.wrapS = THREE.RepeatWrapping;
    this.geometry.setAttribute("position", this.positions);
    this.geometry.setAttribute("uv", this.uvs);
    const indices: number[] = [];
    for (let i = 0; i < this.segments; i++) {
      const b = 2 * i;
      indices.push(b, b + 2, b + 1, b + 1, b + 2, b + 3);
    }
    this.geometry.setIndex(indices);
    for (const material of [
      new THREE.MeshBasicMaterial({ map: this.texture, side: THREE.FrontSide }),
      new THREE.MeshBasicMaterial({ color: RING_COLOURS.inside, side: THREE.BackSide }),
    ]) {
      const mesh = new THREE.Mesh(this.geometry, material);
      mesh.frustumCulled = false;
      this.group.add(mesh);
    }
    this.group.visible = false;
  }

  setText(text: string) {
    if (this.text === text) return;
    this.text = text;
    drawTape(text, this.font, this.canvas);
    this.texture.needsUpdate = true;
  }

  /**
   * Lays the ribbon along `windingPoint`: the first `winding.sweep` of it, in the slab's own scale (`width` world units across,
   * `height` up), so a coil, its sweep-in and the crown are one continuous shape.
   */
  update(winding: Winding, width: number, height: number, seconds: number, clockMs: number) {
    const h = height / width;
    const crown = Math.min(1, winding.crown);
    const turns = COIL.turns + (1 - COIL.turns) * crown;
    const radius = winding.radius + (0.58 - winding.radius) * crown;
    const half = halfBand(radius, TAPE_ASPECT) * width;
    for (let i = 0; i <= this.segments; i++) {
      const u = (i / this.segments) * winding.sweep;
      const [x, y, z] = windingPoint(u, winding, h, seconds, clockMs);
      // The band stands upright along the slab's height at the coil, and tilts with the ring as it becomes the crown.
      this.positions.setXYZ(2 * i, x * width, y * width - half, z * width);
      this.positions.setXYZ(2 * i + 1, x * width, y * width + half, z * width);
      this.uvs.setXY(2 * i, u * turns, 0);
      this.uvs.setXY(2 * i + 1, u * turns, 1);
    }
    this.positions.needsUpdate = true;
    this.uvs.needsUpdate = true;
  }
}
