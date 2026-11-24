import * as THREE from "three";
import type { Sheet } from "@/lib/rip3d/pack-shape";

/** A mesh geometry for one sheet of the pack. */
export function sheetGeometry(sheet: Sheet): THREE.BufferGeometry {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.BufferAttribute(new Float32Array(sheet.positions), 3));
  geometry.setAttribute("uv", new THREE.BufferAttribute(sheet.uvs, 2));
  geometry.setIndex(new THREE.BufferAttribute(sheet.indices, 1));
  geometry.computeVertexNormals();
  return geometry;
}

/** The pack's foil: the printed picture, a little metallic, lit from within so it never goes dull. */
export function foilMaterial(map: THREE.Texture, fades = false): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({
    map,
    alphaTest: 0.5,
    metalness: 0.25,
    roughness: 0.45,
    emissive: 0xffffff,
    emissiveMap: map,
    emissiveIntensity: 0.42,
    transparent: fades,
    envMapIntensity: 0.12,
  });
}
