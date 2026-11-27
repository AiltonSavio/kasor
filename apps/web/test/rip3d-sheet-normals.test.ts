import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { sheetMesh } from "../src/components/rip3d/rip-scene";
import { buildGrid } from "../src/lib/rip3d/pouch";

describe("the pouch's sheets compile with smooth shading from the first render", () => {
  it("have a normal attribute before any frame, so the rim shading's vNormal exists (round 20: 2 dev overlay issues)", () => {
    const { mesh } = sheetMesh(buildGrid(4, 3, 0, 1, false), new THREE.MeshStandardMaterial());
    const normal = mesh.geometry.getAttribute("normal");
    expect(normal).toBeDefined();
    expect(normal.count).toBe(mesh.geometry.getAttribute("position").count);
  });
});
