/** Ink supplies colour and emission. One continuous coating reflects the studio across the entire Pouch. */
export function printedFoil<T>(print: T) {
  return {
    map: print,
    emissiveMap: print,
    roughness: 0.42,
    metalness: 0.25,
    envMapIntensity: 0.3,
    bumpScale: 0.12,
  };
}
