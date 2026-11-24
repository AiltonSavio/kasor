import * as THREE from "three";
import { type burstAt, foilPanels, fragmentFlight } from "@/lib/rip3d/burst";
import { pouchVertex, restState } from "@/lib/rip3d/pouch";

/** The pieces share the pack print. Flipping a piece turns its silver lining toward the light. */
export class FoilBurst {
  readonly group = new THREE.Group();
  private readonly panels = foilPanels();
  private readonly pieces: THREE.Group[] = [];
  private readonly ink: THREE.MeshStandardMaterial;
  private readonly lining: THREE.MeshStandardMaterial;

  constructor(print: THREE.MeshStandardMaterial, environment: THREE.Texture) {
    this.ink = print.clone();
    this.ink.transparent = true;
    this.ink.alphaTest = 0.015;
    this.lining = new THREE.MeshStandardMaterial({
      side: THREE.BackSide,
      map: print.map,
      transparent: true,
      alphaTest: 0.015,
      metalness: 0.71,
      roughness: 0.31,
      envMap: environment,
      envMapIntensity: 1.1,
    });
    // The lining has the same cutout silhouette as the print.
    this.lining.onBeforeCompile = (shader) => {
      shader.fragmentShader = shader.fragmentShader.replace(
        "#include <map_fragment>",
        "#include <map_fragment>\n diffuseColor.rgb=vec3(0.69,0.72,0.75);",
      );
    };
    const state = { ...restState(), breathe: 0, front: 1 };
    for (const { centre, edge } of this.panels) {
      const geometry = new THREE.BufferGeometry();
      const points = [centre, ...edge];
      const positions = new Float32Array(points.length * 3);
      const uvs: number[] = [];
      for (const [i, { u, v }] of points.entries()) {
        pouchVertex(u, v, 1, state, positions, i * 3);
        uvs.push(u, v);
      }
      const pivot = new THREE.Vector3().fromArray(positions);
      geometry.setAttribute("position", new THREE.BufferAttribute(positions, 3));
      geometry.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
      geometry.setIndex(edge.flatMap((_, i) => [0, i + 1, 1 + ((i + 1) % edge.length)]));
      geometry.translate(-pivot.x, -pivot.y, -pivot.z);
      geometry.computeVertexNormals();
      const piece = new THREE.Group();
      const printFace = new THREE.Mesh(geometry, this.ink);
      piece.add(printFace, new THREE.Mesh(geometry, this.lining));
      // The pivot stays at the centre of this patch as the piece spins.
      const anchor = new THREE.Group();
      anchor.position.copy(pivot);
      anchor.add(piece);
      this.group.add(anchor);
      this.pieces.push(piece);
    }
    this.group.visible = false;
  }

  update(burst: ReturnType<typeof burstAt>) {
    this.group.visible = burst.started && burst.progress < 1;
    if (!this.group.visible) return;
    this.ink.opacity = this.lining.opacity = burst.opacity;
    this.pieces.forEach((piece, i) => {
      const flight = fragmentFlight(this.panels[i]!, i, burst.progress);
      piece.position.set(flight.x, flight.y, flight.z);
      piece.rotation.set(flight.pitch, flight.yaw, flight.roll);
    });
  }
}
