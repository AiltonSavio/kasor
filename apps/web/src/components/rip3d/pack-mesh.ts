import * as THREE from "three";
import { printedFoil } from "@/lib/rip3d/foil";

export function foilMaterial(map: THREE.Texture, fades = false): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({
    ...printedFoil(map),
    alphaTest: 0.5,
    emissive: 0xffffff,
    emissiveIntensity: 0.42,
    transparent: fades,
  });
}
