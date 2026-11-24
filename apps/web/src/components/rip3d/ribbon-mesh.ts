import * as THREE from "three";
import { drawTape, RING, RING_COLOURS, TAPE_ASPECT } from "@/lib/rip3d/ring";

/** One strip of ticker tape, with a printed outside and an unprinted reverse. */
export class RibbonMesh {
  readonly group = new THREE.Group();
  private readonly geometry = new THREE.BufferGeometry();
  private readonly segments = 96;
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
    this.group.rotation.set(RING.tiltX, 0, RING.tiltZ, "XZY");
    this.group.visible = false;
  }

  setText(text: string) {
    if (this.text === text) return;
    this.text = text;
    drawTape(text, this.font, this.canvas);
    this.texture.needsUpdate = true;
  }

  update(radius: number, span: number, sweep: number, spin: number) {
    const halfHeight = (Math.PI * radius) / TAPE_ASPECT;
    for (let i = 0; i <= this.segments; i++) {
      const u = (i / this.segments) * sweep;
      const angle = u * 2 * Math.PI - spin;
      const x = radius * Math.sin(angle);
      const z = radius * Math.cos(angle);
      const y = (u - 0.5) * span;
      this.positions.setXYZ(2 * i, x, y - halfHeight, z);
      this.positions.setXYZ(2 * i + 1, x, y + halfHeight, z);
      this.uvs.setXY(2 * i, u, 0);
      this.uvs.setXY(2 * i + 1, u, 1);
    }
    this.positions.needsUpdate = true;
    this.uvs.needsUpdate = true;
  }
}
