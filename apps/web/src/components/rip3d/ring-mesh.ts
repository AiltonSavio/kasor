import * as THREE from "three";
import { drawTape, RING, RING_COLOURS, TAPE_ASPECT } from "@/lib/rip3d/ring";

/**
 * The ticker ring in the scene: a real band in depth, tilted, circling the object. Its outside carries the prices; where
 * the band's back faces the viewer (the far side, seen from the inside) it is a plain darker band, never mirrored text.
 * Depth testing makes it pass behind the pack or slab and in front of them.
 */
export class RingMesh {
  readonly group = new THREE.Group();
  private readonly spinner = new THREE.Group();
  private readonly geometry: THREE.CylinderGeometry;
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
    // The band goes round once: as tall as its length over the tape's proportions, in units of the ring's radius.
    this.geometry = new THREE.CylinderGeometry(1, 1, (2 * Math.PI) / TAPE_ASPECT, 96, 1, true);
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
    const a = new THREE.Mesh(this.geometry, outside);
    const b = new THREE.Mesh(this.geometry, inside);
    a.renderOrder = b.renderOrder = 2;
    this.spinner.add(a, b);
    this.group.add(this.spinner);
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

  /** `centre` and `radius` in scene units; `angle` the orbit angle; `alpha` how much of it shows. */
  update(centre: THREE.Vector3, radius: number, angle: number, alpha: number): void {
    this.group.visible = alpha > 0.004;
    if (!this.group.visible) return;
    this.group.position.copy(centre);
    this.group.scale.setScalar(radius);
    this.spinner.rotation.y = -angle;
    for (const m of this.materials) m.opacity = alpha;
  }

  dispose(): void {
    this.geometry.dispose();
    for (const m of this.materials) m.dispose();
    this.texture.dispose();
  }
}
