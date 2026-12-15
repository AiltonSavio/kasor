import type { PackMark } from "@/lib/pouchFace";

/**
 * The scene's code and the pack's face, fetched before the scene is needed, so it opens ready to tear: a rip fetches
 * them while the payment is taken, the studio's sample before it opens. Settles when both are in, or have failed.
 */
export function preloadScene(
  pack: { price: number; category: { label: string } },
  { sealImage, sealName, sealPath }: PackMark,
  reduced: boolean,
): Promise<void> {
  const layer = import("./RipOverlay");
  const scene = import("./rip3d/Rip3D").then((m) => (reduced ? undefined : m.preloadRip3D()));
  const face =
    reduced || sealImage?.startsWith("data:")
      ? undefined
      : import("@/lib/packFace").then(({ packFaceUrl }) =>
          packFaceUrl({ price: pack.price, category: pack.category.label, sealImage, sealName, sealPath }),
        );
  return Promise.allSettled([layer, scene, face]).then(() => undefined);
}
