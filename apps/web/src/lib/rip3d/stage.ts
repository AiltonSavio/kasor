/**
 * What the rip overlay shows around its 3D scene. The flat pack stands where the 3D pack will be until the scene is up (and
 * throughout the plain cross-fade), and the tear prompt waits for the 3D pack it talks about.
 */
export function ripStage(s: { mode: "3d" | "fade"; sceneReady: boolean; hinting: boolean }): {
  flatPack: boolean;
  hint: boolean;
} {
  if (s.mode === "fade") return { flatPack: true, hint: false };
  return { flatPack: !s.sceneReady, hint: s.sceneReady && s.hinting };
}

/** One pack face (art, price, name) drawn as a texture, so a warm-up and the rip share the drawing. */
export const faceKey = (src: string, price: number, category?: string) => `${src}|${price}|${category ?? ""}`;
