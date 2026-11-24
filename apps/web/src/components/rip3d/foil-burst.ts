import * as THREE from "three";
import { type burstAt, foilPanels, fragmentFlight } from "@/lib/rip3d/burst";
import { pouchVertex, restState } from "@/lib/rip3d/pouch";

/** The pieces share the pack print. Flipping a piece turns its silver lining toward the light. */
export class FoilBurst {
  readonly group = new THREE.Group();
  private readonly panels = foilPanels();
  private readonly pieces: THREE.Group[] = [];
  private readonly inks: THREE.MeshStandardMaterial[] = [];
  private readonly linings: THREE.MeshStandardMaterial[] = [];
  private readonly euler = new THREE.Euler();
  private readonly normal = new THREE.Vector3();
  private readonly light = new THREE.Vector3(-0.35, 0.55, 0.75).normalize();

  constructor(print: THREE.MeshStandardMaterial, environment: THREE.Texture) {
    const ink = print.clone();
    ink.transparent = true;
    ink.alphaTest = 0.015;
    const lining = new THREE.MeshStandardMaterial({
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
    lining.onBeforeCompile = (shader) => {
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
      // Each piece has its own materials, so each can catch the light on its own.
      const pieceInk = ink.clone();
      const pieceLining = lining.clone();
      pieceLining.onBeforeCompile = lining.onBeforeCompile;
      this.inks.push(pieceInk);
      this.linings.push(pieceLining);
      const piece = new THREE.Group();
      piece.add(new THREE.Mesh(geometry, pieceInk), new THREE.Mesh(geometry, pieceLining));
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
    this.pieces.forEach((piece, i) => {
      const flight = fragmentFlight(this.panels[i]!, i, burst.progress);
      piece.position.set(flight.x, flight.y, flight.z);
      this.euler.set(flight.pitch, flight.yaw, flight.roll);
      piece.rotation.copy(this.euler);
      // A piece glints when the side it shows faces the light: the print on its front, the silver lining on its back.
      this.normal.set(0, 0, 1).applyEuler(this.euler);
      const facing = this.normal.dot(this.light);
      const front = Math.max(0, facing) ** 14;
      const back = Math.max(0, -facing) ** 14;
      const ink = this.inks[i]!;
      const lining = this.linings[i]!;
      ink.opacity = lining.opacity = burst.opacity;
      ink.emissiveIntensity = 0.32 + 1.5 * front;
      lining.emissive.setScalar(back);
      lining.emissiveIntensity = 1.4;
    });
  }
}
