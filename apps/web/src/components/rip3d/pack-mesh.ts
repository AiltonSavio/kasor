import * as THREE from "three";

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
