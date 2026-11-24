import * as THREE from "three";

export { RipScene, type RipTextures } from "./rip-scene";

/** The renderer for the rip's canvas: transparent, so the Reveal shows through when the backdrop fades. */
export function createRenderer(canvas: HTMLCanvasElement): THREE.WebGLRenderer {
  return new THREE.WebGLRenderer({
    canvas,
    antialias: true,
    alpha: true,
    powerPreference: "high-performance",
  });
}

/** Loads an image as a texture; rejects when it cannot be read, so the caller falls back instead of waiting. */
export function loadTexture(src: string): Promise<{ texture: THREE.Texture; width: number; height: number }> {
  return new Promise((resolve, reject) => {
    new THREE.TextureLoader().setCrossOrigin("anonymous").load(
      src,
      (texture) => {
        const image = texture.image as { width: number; height: number };
        resolve({ texture, width: image.width, height: image.height });
      },
      undefined,
      () => reject(new Error(`texture ${src} could not be loaded`)),
    );
  });
}
