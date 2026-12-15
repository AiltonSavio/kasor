import * as THREE from "three";
import { drawTape, RING_COLOURS, TAPE_ASPECT, type TapeContent } from "@/lib/rip3d/ring";
import { ribbonVerts, type Winding } from "@/lib/rip3d/winding";

export class RibbonMesh {
  readonly group = new THREE.Group();
  private readonly geometry = new THREE.BufferGeometry();
  private readonly segments = 200;
  private readonly positions = new THREE.BufferAttribute(new Float32Array((this.segments + 1) * 6), 3);
  private readonly uvs = new THREE.BufferAttribute(new Float32Array((this.segments + 1) * 4), 2);
  private readonly canvas = document.createElement("canvas");
  private readonly texture: THREE.CanvasTexture;
  private printed: string | undefined;

  constructor(private readonly font: string) {
    drawTape(undefined, font, this.canvas);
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

  /** Prints the tape again only when its words or mark changed: a plain band until the ribbon is known. */
  setContent(content: TapeContent | undefined) {
    if (this.printed === content?.key) return;
    this.printed = content?.key;
    drawTape(content, this.font, this.canvas);
    this.texture.needsUpdate = true;
  }

  update(winding: Winding, width: number, height: number, clockMs: number) {
    const v = ribbonVerts(winding, height / width, clockMs, TAPE_ASPECT, this.segments);
    for (let i = 0; i <= this.segments; i++) {
      const [x, y, z] = v.points[i]!;
      const half = v.half[i]! * width;
      this.positions.setXYZ(2 * i, x * width, y * width - half, z * width);
      this.positions.setXYZ(2 * i + 1, x * width, y * width + half, z * width);
      this.uvs.setXY(2 * i, v.uv[i]!, 0);
      this.uvs.setXY(2 * i + 1, v.uv[i]!, 1);
    }
    this.positions.needsUpdate = true;
    this.uvs.needsUpdate = true;
  }
}
